import { useMemo, useRef } from "react";
import { collectFileNames } from "@/components/markdown/source";
import { useSparseLocalQueries } from "@/data/query";
import { i18n } from "@/i18n/i18next";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import type { FileNameReference } from "./named-files";
import type { InlinePathTarget } from "./parse";
import { useAssistantFileLinkEnvironment, type AssistantFileLinkDaemonClient } from "./provider";
import { joinWorkspacePath } from "./resolver";

export type NamedFiles = ReadonlyMap<string, InlinePathTarget>;

const COLLECT_NAMES_MS = 50;
/** The most names a host accepts in one lookup. */
const MAX_NAMES_PER_LOOKUP = 200;
const FOUND_FILE_STALE_MS = 60_000;
/** Words such as `Node.js` look like names in every message, and each lookup walks the folder. */
const ASK_AGAIN_AFTER_MS = 5_000;
const NO_NAMES: ReadonlyMap<string, FileNameReference> = new Map();

/**
 * The files that the host found for the names in a chat text, by the name as the text shows it.
 * Undefined when nobody can look names up here, so links stay a guess from the text alone.
 */
export function useNamedFiles({
  text,
  streaming,
  enabled,
}: {
  text: string;
  streaming: boolean;
  enabled: boolean;
}): NamedFiles | undefined {
  const { client, serverId, workspaceRoot, linkNamedFiles } = useAssistantFileLinkEnvironment();
  // COMPAT(fileNameLookup): added in v0.24.0, remove gate after 2027-06-30.
  const isSupported = useHostFeature(serverId, "fileNameLookup");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const cwd = workspaceRoot?.trim() ?? "";
  const looksUpNames = enabled && linkNamedFiles === true && isSupported && cwd !== "";

  // The last name of a streaming text is often cut short.
  const readsText = looksUpNames && !streaming;
  const references = useMemo(
    () => (readsText ? collectFileNames(text) : NO_NAMES),
    [readsText, text],
  );
  const names = [...new Set([...references.values()].map((reference) => reference.name))];
  const results = useSparseLocalQueries<string | null>(
    names.map((name) => ({
      queryKey: ["namedFile", serverId ?? null, cwd, name],
      queryFn: async ({ client: queryClient, queryKey }) => {
        if (!client) throw new Error(i18n.t("workspaceSetup.errors.hostDisconnected"));
        const last = queryClient.getQueryState(queryKey);
        if (last?.data === null) await waitToAskAgain(last.dataUpdatedAt);
        return findNamedFile({ client, cwd, name });
      },
      // A failed lookup is no answer. It runs again when the host is back.
      enabled: isConnected && client != null,
      retry: false,
      dataShape: "value",
      staleTimeMs: FOUND_FILE_STALE_MS,
      // Agents name a file before they write it, so a later mention asks again. The mentions that
      // come while that question waits share it.
      refetchOnMount: (query) => (query.state.data === null ? "always" : true),
    })),
  );

  const paths = new Map(names.map((name, index) => [name, results[index]?.data]));
  const files = new Map<string, InlinePathTarget>();
  for (const [shown, { name, lineStart, lineEnd }] of references) {
    const found = paths.get(name);
    if (!found) continue;
    const path = joinWorkspacePath(cwd, found);
    files.set(shown, { raw: path, path, lineStart, lineEnd });
  }
  const stableFiles = useStableFiles(files);
  return looksUpNames ? stableFiles : undefined;
}

/** Keeps one map for equal files: a new map makes the Markdown engine render the text again. */
function useStableFiles(files: NamedFiles): NamedFiles {
  const signature = JSON.stringify([...files]);
  const stableRef = useRef<{ signature: string; files: NamedFiles } | null>(null);
  if (stableRef.current?.signature !== signature) {
    stableRef.current = { signature, files };
  }
  return stableRef.current.files;
}

function waitToAskAgain(answeredAt: number): Promise<void> {
  const remaining = answeredAt + ASK_AGAIN_AFTER_MS - Date.now();
  // The clock can go back after the answer.
  const wait = Math.min(ASK_AGAIN_AFTER_MS, Math.max(0, remaining));
  return new Promise((resolve) => setTimeout(resolve, wait));
}

interface NameRequest {
  name: string;
  resolve: (path: string | null) => void;
  reject: (error: unknown) => void;
}

interface NameLookup {
  client: AssistantFileLinkDaemonClient;
  cwd: string;
}

/** Names that wait for a lookup, by folder. A folder is here only while its lookups run. */
const waitingNames = new WeakMap<AssistantFileLinkDaemonClient, Map<string, NameRequest[]>>();

/** Asks for one name. Each lookup walks the folder, so names asked together share one. */
function findNamedFile({
  client,
  cwd,
  name,
}: NameLookup & { name: string }): Promise<string | null> {
  const folders = waitingNames.get(client) ?? new Map<string, NameRequest[]>();
  waitingNames.set(client, folders);
  return new Promise((resolve, reject) => {
    const request = { name, resolve, reject };
    const waiting = folders.get(cwd);
    if (waiting) {
      waiting.push(request);
      return;
    }
    const requests = [request];
    folders.set(cwd, requests);
    void answerNames({ client, cwd, requests, onIdle: () => folders.delete(cwd) });
  });
}

async function answerNames({
  client,
  cwd,
  requests,
  onIdle,
}: NameLookup & { requests: NameRequest[]; onIdle: () => void }): Promise<void> {
  while (requests.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, COLLECT_NAMES_MS));
    const asked = requests.splice(0, MAX_NAMES_PER_LOOKUP);
    try {
      const paths = await lookUpNames({ client, cwd, names: asked.map(({ name }) => name) });
      for (const { name, resolve } of asked) resolve(paths.get(name) ?? null);
    } catch (error) {
      for (const { reject } of asked) reject(error);
    }
  }
  // In the same tick as the last check, so no name can join a folder that nobody reads again.
  onIdle();
}

async function lookUpNames({
  client,
  cwd,
  names,
}: NameLookup & { names: string[] }): Promise<ReadonlyMap<string, string>> {
  if (!client.findFilesByNames) throw new Error("Host cannot look up file names");
  const { files, error } = await client.findFilesByNames({ cwd, names });
  if (error !== null) throw new Error(error);
  return new Map(files.filter(isInsideAndNamed).map((file) => [file.name, file.path]));
}

// The start of a path that the opener does not read as relative to the workspace, or a way out of it.
// The opener drops a leading "./", so the text after a "." segment could be such a start too.
const LEAVES_WORKSPACE = /^(?:[\s/]|~(?:\/|$)|[a-z]:)|\\|(?:^|\/)\.\.?(?:\/|$)/i;

/** A link opens the file that its text names, whatever the host answers. */
function isInsideAndNamed({ name, path }: { name: string; path: string }): boolean {
  const asked = name.split("/").filter((segment) => segment && segment !== ".");
  return !LEAVES_WORKSPACE.test(path) && toMatchKey(path).endsWith(toMatchKey(asked.join("/")));
}

// Hosts match names across letter case and accent composition.
function toMatchKey(path: string): string {
  return `/${path}`.normalize("NFC").toLowerCase();
}
