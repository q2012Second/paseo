import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PortalProvider } from "@gorhom/portal";
import { act, useState, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { preloadMarkdownParser } from "react-native-enriched-markdown";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { AgentCommandsProvider, type AgentSlashCommand } from "@/agent-commands";
import { agentCommandsQueryKey } from "@/agent-commands/cache";
import { AssistantFileLinkResolverProvider, type InlinePathTarget } from "@/assistant-file-links";
import { ComposerEditingSession } from "@/composer/editing-session";
import type { ToastApi } from "@/components/toast-host";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { FloatingPanelPortalHost } from "@/components/ui/floating-panel-portal";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { createRegistriesRoot } from "@/core-actions/testing";
import {
  PointerCapabilitiesProvider,
  type PointerCapabilitiesSource,
} from "@/hooks/pointer-capabilities";
import { i18n } from "@/i18n/i18next";
import { getHostRuntimeStore, type HostRuntimeSnapshot } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import { getShortcutOs } from "@/utils/shortcut-platform";
import type { OpenFileDisposition } from "@/workspace/file-open";
import type { WebLinkPressOptions } from "@/assistant-file-links";
import { FileLinkHoverPreview } from "./file-link-preview.web";
import type { MarkdownLinkPreview } from "./link-preview-context";
import { MarkdownRenderer } from "./renderer";

const QA_SCREENSHOT_DIR = (import.meta as { env?: Record<string, string | undefined> }).env
  ?.VITE_FILE_LINK_PREVIEW_QA_DIR;

async function capture(filename: string) {
  if (!QA_SCREENSHOT_DIR) return;
  await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/${filename}` });
}

const ROOT = "/repo";
const MOD_KEY = getShortcutOs() === "mac" ? "Meta" : "Control";
const A_TS = Array.from(
  { length: 1000 },
  (_, index) => `export const value${index + 1} = ${index + 1};`,
).join("\n");

type HostFile =
  | { kind: "text"; text: string }
  | { kind: "image"; bytes: Uint8Array; mime: string }
  | { kind: "binary"; size: number };

interface FileRead {
  cwd: string;
  path: string;
  maxBytes: number | undefined;
}

/** A host holding made-up files. It refuses a read over `maxBytes` as the daemon does. */
function bytesOf(file: HostFile): Uint8Array {
  if (file.kind === "text") return new TextEncoder().encode(file.text);
  if (file.kind === "image") return file.bytes;
  return new Uint8Array(file.size);
}

function createHost(files: Record<string, HostFile>) {
  const reads: FileRead[] = [];
  const searches: string[] = [];
  function isFolder(path: string) {
    return Object.keys(files).some((file) => file.startsWith(`${path}/`));
  }
  const client = {
    async findFilesByNames({ names }: { names: string[] }) {
      const found = names.flatMap((name) => {
        const folder = name.replace(/^\.\//, "");
        if (isFolder(folder)) return [{ name, path: folder }];
        const matches = Object.keys(files).filter(
          (path) => path === name || path.endsWith(`/${name}`),
        );
        return matches.length === 1 ? [{ name, path: matches[0] }] : [];
      });
      return { files: found, error: null };
    },
    async readFileConditional(cwd: string, path: string, options?: { maxBytes?: number }) {
      reads.push({ cwd, path, maxBytes: options?.maxBytes });
      const file = files[path];
      if (!file) throw new Error(`ENOENT: no such file or directory, open '${cwd}/${path}'`);
      const bytes = bytesOf(file);
      if (options?.maxBytes !== undefined && bytes.byteLength > options.maxBytes) {
        throw new Error("File is too large to display");
      }
      return {
        status: "modified" as const,
        path,
        bytes,
        mime: file.kind === "image" ? file.mime : "text/plain",
        size: bytes.byteLength,
        kind: file.kind,
        modifiedAt: "2026-01-01T00:00:00.000Z",
      };
    },
    async listDirectory(_cwd: string, path: string) {
      if (!isFolder(path)) throw new Error("Requested path is not a directory");
      return {};
    },
    async getDirectorySuggestions({ query }: { query: string }) {
      searches.push(query);
      const entries = Object.keys(files)
        .filter((path) => path === query || path.endsWith(`/${query}`))
        .map((path) => ({ path, kind: "file" as const }));
      return { entries, error: null };
    },
  };
  return { client: client as unknown as DaemonClient, reads, searches };
}

async function pngBytes(): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 96;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Expected a 2d canvas");
  context.fillStyle = "#2563eb";
  context.fillRect(0, 0, 160, 96);
  context.fillStyle = "#facc15";
  context.beginPath();
  context.arc(80, 48, 30, 0, Math.PI * 2);
  context.fill();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Expected a PNG");
  return new Uint8Array(await blob.arrayBuffer());
}

const FINE_POINTER: PointerCapabilitiesSource = {
  getSnapshot: () => FINE_SNAPSHOT,
  subscribe: () => () => {},
  hasTouchPrimaryPointer: () => false,
};
const FINE_SNAPSHOT = { finePointer: true, touchScreen: false };
const COARSE_POINTER: PointerCapabilitiesSource = {
  getSnapshot: () => COARSE_SNAPSHOT,
  subscribe: () => () => {},
  hasTouchPrimaryPointer: () => true,
};
const COARSE_SNAPSHOT = { finePointer: false, touchScreen: true };

type OpenCall = [InlinePathTarget, OpenFileDisposition, WebLinkPressOptions | undefined];

let root: Root;
let container: HTMLDivElement;
let opened: OpenCall[];
let toast: ToastApi & { show: ReturnType<typeof vi.fn> };
let setPanelActive: (active: boolean) => void;
let setChatShown: (shown: boolean) => void;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  await preloadMarkdownParser();
  container = document.createElement("div");
  document.body.append(container);
  root = createRegistriesRoot(container);
  opened = [];
  toast = { show: vi.fn(() => () => {}), copied: vi.fn(), error: vi.fn() };
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function recordOpen(...call: OpenCall) {
  opened.push(call);
}

const SCROLLER_STYLE = { height: 420, overflowY: "auto", padding: 24, width: 760 } as const;
const SPACER_STYLE = { height: 1200 } as const;

const SERVER_ID = "server-1";
const AGENT_ID = "agent-1";

function Harness({
  text,
  host,
  pointer,
  destinations,
  agentCommands,
  linkNamedFiles,
}: {
  text: string;
  host: ReturnType<typeof createHost>;
  pointer: PointerCapabilitiesSource;
  destinations?: "host" | "https";
  agentCommands: boolean;
  linkNamedFiles?: boolean;
}): ReactNode {
  const [active, setActive] = useState(true);
  const [shown, setShown] = useState(true);
  const [editingSession] = useState(() => new ComposerEditingSession());
  setPanelActive = setActive;
  setChatShown = setShown;
  const markdown = (
    <MarkdownRenderer text={text} destinations={destinations} agentCommands={agentCommands} />
  );
  return (
    <AppShell pointer={pointer}>
      <div data-testid="chat-scroller" style={SCROLLER_STYLE}>
        <RetainedPanelActivity active={active}>
          {shown ? (
            <AssistantFileLinkResolverProvider
              client={host.client}
              serverId={SERVER_ID}
              workspaceRoot={ROOT}
              linkNamedFiles={linkNamedFiles}
              toast={toast}
              onOpenWorkspaceFile={recordOpen}
            >
              {agentCommands ? (
                <AgentCommandsProvider
                  serverId={SERVER_ID}
                  agentId={AGENT_ID}
                  workspaceId={null}
                  editingSession={editingSession}
                  enabled
                >
                  {markdown}
                </AgentCommandsProvider>
              ) : (
                markdown
              )}
            </AssistantFileLinkResolverProvider>
          ) : null}
        </RetainedPanelActivity>
        <div style={SPACER_STYLE} />
      </div>
    </AppShell>
  );
}

function AppShell({
  pointer,
  children,
}: {
  pointer: PointerCapabilitiesSource;
  children: ReactNode;
}): ReactNode {
  return (
    <PointerCapabilitiesProvider value={pointer}>
      <PortalProvider shouldAddRootHost={false}>
        <button type="button">Outside</button>
        {children}
        <FloatingPanelPortalHost />
      </PortalProvider>
    </PointerCapabilitiesProvider>
  );
}

let queryClient: QueryClient;

function renderInApp(content: ReactNode) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <ToastApiProvider api={toast}>{content}</ToastApiProvider>
        </I18nextProvider>
      </QueryClientProvider>,
    ),
  );
}

function renderChat(
  text: string,
  host: ReturnType<typeof createHost>,
  options: {
    pointer?: PointerCapabilitiesSource;
    destinations?: "host" | "https";
    agentCommands?: boolean;
    linkNamedFiles?: boolean;
  } = {},
) {
  renderInApp(
    <Harness
      linkNamedFiles={options.linkNamedFiles}
      text={text}
      host={host}
      pointer={options.pointer ?? FINE_POINTER}
      destinations={options.destinations}
      agentCommands={options.agentCommands ?? false}
    />,
  );
}

/** Two Markdown files of one workspace, each resolving relative links against its own folder. */
function renderDocuments(
  documents: { testId: string; folder: string; text: string }[],
  host: ReturnType<typeof createHost>,
) {
  renderInApp(
    <AppShell pointer={FINE_POINTER}>
      {documents.map((document) => (
        <div key={document.testId} data-testid={document.testId}>
          <AssistantFileLinkResolverProvider
            client={host.client}
            serverId={SERVER_ID}
            workspaceRoot={ROOT}
            relativePathBase={`${ROOT}/${document.folder}`}
            toast={toast}
            onOpenWorkspaceFile={recordOpen}
          >
            <MarkdownRenderer text={document.text} />
          </AssistantFileLinkResolverProvider>
        </div>
      ))}
    </AppShell>,
  );
}

// Only timers are faked, so the browser driver keeps real time while the card's delays are
// stepped by hand. Every "never opens" check runs this way instead of sleeping.
function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const BROKEN_SOURCE = { href: "src/broken.ts" };
const FAILING_PREVIEW: MarkdownLinkPreview = {
  serverId: SERVER_ID,
  workspaceRoot: ROOT,
  relativePathBase: undefined,
  sourceOf: () => null,
  isImage: () => false,
  read: () => Promise.reject(new Error("inspect failed")),
};

const OPEN_DELAY_MS = 1000;
const card = () => page.getByTestId("file-link-preview");
const link = (name: string) => page.getByRole("link", { name, exact: true });
const outside = () => page.getByRole("button", { name: "Outside" });

async function openCard(name: string) {
  await link(name).hover();
  await expect.element(card(), { timeout: 3000 }).toBeVisible();
}

async function closeCard() {
  await outside().hover();
  await expect.element(card()).not.toBeInTheDocument();
}

function gutterNumbers(): number[] {
  const surface = card().element();
  return Array.from(surface.querySelectorAll("[data-pmono] > div"))
    .map((row) => Number.parseInt(row.textContent ?? "", 10))
    .filter((value) => !Number.isNaN(value));
}

describe("file link hover preview", () => {
  it("opens under the link once the pointer has rested, with the file's lines", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts) to see the values.", host);

    const start = performance.now();
    await link("a.ts").hover();
    await expect.element(card(), { timeout: 3000 }).toBeVisible();
    expect(performance.now() - start).toBeGreaterThanOrEqual(OPEN_DELAY_MS);

    await expect.element(card()).toHaveTextContent("export const value1 = 1;");
    await expect.element(card()).toHaveTextContent("1000 lines");
    await expect.element(card()).toHaveTextContent("a.ts");
    const linkRect = link("a.ts").element().getBoundingClientRect();
    const cardRect = card().element().getBoundingClientRect();
    expect(cardRect.top).toBeGreaterThanOrEqual(linkRect.bottom);
    expect(cardRect.top - linkRect.bottom).toBeLessThanOrEqual(8);
    expect(cardRect.height).toBeLessThanOrEqual(360);
    expect(host.reads).toEqual([{ cwd: ROOT, path: "src/a.ts", maxBytes: 1024 * 1024 }]);
    expect(page.getByRole("tooltip").query()).toBeNull();
    await capture("text-file.png");
  });

  it("reads nothing before the delay or for a short hover", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    fakeTimers();

    await link("a.ts").hover();
    advance(OPEN_DELAY_MS - 1);
    expect(card().query()).toBeNull();
    await outside().hover();
    advance(10_000);

    expect(card().query()).toBeNull();
    expect(host.reads).toEqual([]);
  });

  it("keeps the path tooltip away while the card waits to open, and shows it on keyboard focus", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](/repo/src/a.ts) now.", host);
    fakeTimers();

    await link("a.ts").hover();
    advance(OPEN_DELAY_MS - 1);
    expect(page.getByRole("tooltip").query()).toBeNull();
    advance(1);
    vi.useRealTimers();
    await expect.element(card(), { timeout: 3000 }).toBeVisible();
    expect(page.getByRole("tooltip").query()).toBeNull();
    await closeCard();

    await outside().click();
    await userEvent.keyboard("{Tab}");
    await expect.element(link("a.ts")).toHaveFocus();
    await expect.element(page.getByRole("tooltip")).toHaveTextContent("src/a.ts");
    expect(card().query()).toBeNull();
  });

  it("gives inline code no card once it turns out to name an agent command", async () => {
    const host = createHost({ review: { kind: "text", text: "not a command" } });
    renderChat("Run `/review` before you merge.", host, { agentCommands: true });
    const commandLink = page.getByRole("link", { name: "/review", exact: true });
    await expect.element(commandLink).toBeVisible();
    // Before the names load it reads as an absolute path, which has a card.
    await commandLink.hover();
    await expect.element(card(), { timeout: 3000 }).toBeVisible();
    await closeCard();
    host.reads.length = 0;

    const commands: AgentSlashCommand[] = [
      { name: "review", description: "Review the diff", argumentHint: "" },
    ];
    act(() => {
      queryClient.setQueryData(
        agentCommandsQueryKey({ serverId: SERVER_ID, agentId: AGENT_ID }),
        commands,
      );
    });
    await commandLink.hover();
    fakeTimers();
    advance(10_000);

    expect(card().query()).toBeNull();
    expect(host.reads).toEqual([]);
  });

  it("reuses a fresh read when the pointer comes back to the same link", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);

    await openCard("a.ts");
    await expect.element(card()).toHaveTextContent("1000 lines");
    await closeCard();
    await openCard("a.ts");

    await expect.element(card()).toHaveTextContent("1000 lines");
    expect(host.reads).toHaveLength(1);
  });

  it("reads a relative link against the folder of the file that holds it", async () => {
    const host = createHost({
      "docs/a.ts": { kind: "text", text: "export const folder = 'docs';" },
      "other/a.ts": { kind: "text", text: "export const folder = 'other';" },
    });
    renderDocuments(
      [
        { testId: "doc-one", folder: "docs", text: "See [a.ts](./a.ts)." },
        { testId: "doc-two", folder: "other", text: "See [a.ts](./a.ts)." },
      ],
      host,
    );
    const linkIn = (testId: string) =>
      page.getByTestId(testId).getByRole("link", { name: "a.ts", exact: true });

    await linkIn("doc-one").hover();
    await expect.element(card(), { timeout: 3000 }).toHaveTextContent("folder = 'docs'");
    await closeCard();
    await linkIn("doc-two").hover();
    await expect.element(card(), { timeout: 3000 }).toHaveTextContent("folder = 'other'");

    expect(host.reads.map((read) => read.path)).toEqual(["docs/a.ts", "other/a.ts"]);
  });

  it("reads an image again after its card closed, also when the link names a line", async () => {
    const host = createHost({
      "assets/pic.png": { kind: "image", bytes: await pngBytes(), mime: "image/png" },
    });
    renderChat("See [the picture](assets/pic.png:12).", host);

    await openCard("the picture");
    await expect.poll(() => card().element().querySelector("img") !== null).toBe(true);
    await closeCard();
    await openCard("the picture");
    await expect.poll(() => card().element().querySelector("img") !== null).toBe(true);

    expect(host.reads.map((read) => read.path)).toEqual(["assets/pic.png", "assets/pic.png"]);
  });

  it("says the preview failed when the read itself fails", async () => {
    renderInApp(
      <AppShell pointer={FINE_POINTER}>
        <FileLinkHoverPreview source={BROKEN_SOURCE} preview={FAILING_PREVIEW}>
          <a href="#broken">broken.ts</a>
        </FileLinkHoverPreview>
      </AppShell>,
    );

    await openCard("broken.ts");

    await expect.element(card()).toHaveTextContent("Failed to load file preview");
    expect(card().element().textContent).not.toContain("Loading");
  });

  it("reads only the file whose card opens, however many links render", async () => {
    const files: Record<string, HostFile> = {};
    const links: string[] = [];
    for (let index = 1; index <= 20; index += 1) {
      files[`src/file${index}.ts`] = { kind: "text", text: `export const n = ${index};` };
      links.push(`[file${index}](src/file${index}.ts)`);
    }
    const host = createHost(files);
    renderChat(`Files: ${links.join(", ")}.`, host);
    await expect.element(link("file20")).toBeVisible();
    expect(host.reads).toEqual([]);

    await openCard("file7");
    await expect.element(card()).toHaveTextContent("export const n = 7;");

    expect(host.reads.map((read) => read.path)).toEqual(["src/file7.ts"]);
  });

  it("stays open while the pointer moves onto the card, and closes once it leaves both", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");

    fakeTimers();
    await card().hover();
    advance(10_000);
    expect(card().query()).not.toBeNull();
    vi.useRealTimers();

    await closeCard();
  });

  it("closes on Escape", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");

    await userEvent.keyboard("{Escape}");

    await expect.element(card()).not.toBeInTheDocument();
  });

  it("closes on a click, which still opens the file once, and does not come back", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");

    await link("a.ts").click();

    expect(card().query()).toBeNull();
    await expect.poll(() => opened.length).toBe(1);
    expect(opened[0]?.[0].path).toMatch(/src\/a\.ts$/);
    expect(opened[0]?.[1]).toBe("preferred");
    expect(opened[0]?.[2]).toEqual({ invertWebLinkTarget: false });
    fakeTimers();
    advance(10_000);
    expect(card().query()).toBeNull();
    vi.useRealTimers();

    await userEvent.click(link("a.ts"), { modifiers: [MOD_KEY] });
    await expect.poll(() => opened.length).toBe(2);
    expect(opened[1]?.[1]).toBe("preferred");
    expect(opened[1]?.[2]).toEqual({ invertWebLinkTarget: true });
  });

  it("closes when the chat scrolls the link", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");

    page.getByTestId("chat-scroller").element().scrollTop = 40;

    await expect.element(card()).not.toBeInTheDocument();
  });

  it("scrolls inside the card without closing it", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");
    await expect.element(card()).toHaveTextContent("value1 =");

    const body = card().element().querySelector<HTMLElement>("[data-pmono]")?.parentElement;
    if (!body) throw new Error("Expected the card body");
    await card().hover();
    fakeTimers();
    act(() => {
      body.scrollTop = 200;
      body.dispatchEvent(new Event("scroll"));
    });
    advance(10_000);

    expect(card().query()).not.toBeNull();
  });

  it("leaves no card when the chat is switched away or unmounted", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host);
    await openCard("a.ts");

    act(() => setPanelActive(false));
    await expect.element(card()).not.toBeInTheDocument();
    fakeTimers();
    act(() => setPanelActive(true));
    advance(10_000);
    expect(card().query()).toBeNull();
    vi.useRealTimers();

    await outside().hover();
    await openCard("a.ts");
    act(() => setChatShown(false));
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("shows the linked line tinted in a window around it", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("See [the value](/repo/src/a.ts:120) in the file.", host);
    await openCard("the value");
    await expect.element(card()).toHaveTextContent("export const value120 = 120;");

    const numbers = gutterNumbers();
    expect(numbers).toContain(120);
    expect(numbers[0]).toBeGreaterThanOrEqual(1);
    expect(numbers[0]).toBeLessThanOrEqual(120);
    expect(numbers.length).toBeLessThanOrEqual(500);
    const marked = Array.from(card().element().querySelectorAll("[data-marked-line]"));
    expect(marked.map((row) => Number.parseInt(row.textContent ?? "", 10))).toEqual([120]);
    const body = marked[0]?.closest("[data-pmono]")?.parentElement;
    if (!body || !marked[0]) throw new Error("Expected the marked row in the body");
    const rowRect = marked[0].getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    expect(rowRect.top).toBeGreaterThanOrEqual(bodyRect.top);
    expect(rowRect.bottom).toBeLessThanOrEqual(bodyRect.bottom);
    await capture("line-link.png");
  });

  it("shows an image file as an image and frees its URL on close", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const host = createHost({
      "assets/logo.png": { kind: "image", bytes: await pngBytes(), mime: "image/png" },
    });
    renderChat("The app uses `logo.png` as its mark.", host);
    await openCard("logo.png");

    const image = card().element().querySelector("img");
    await expect.poll(() => image?.complete && image.naturalWidth > 0).toBe(true);
    const src = image?.getAttribute("src") ?? "";
    expect(src.startsWith("blob:")).toBe(true);
    expect(host.reads).toEqual([
      { cwd: ROOT, path: "assets/logo.png", maxBytes: 10 * 1024 * 1024 },
    ]);
    await capture("image.png");

    await closeCard();
    expect(revoke).toHaveBeenCalledWith(src);
  });

  it("says a missing file is not found, without a toast", async () => {
    const host = createHost({});
    renderChat("Open [gone.ts](src/gone.ts).", host);
    await openCard("gone.ts");

    await expect.element(card()).toHaveTextContent("File not found");
    expect(toast.show).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    await capture("missing-file.png");
  });

  it("says a file over the read cap is too large", async () => {
    const host = createHost({ "logs/big.log": { kind: "binary", size: 2 * 1024 * 1024 } });
    renderChat("See [the log](logs/big.log).", host);
    await openCard("the log");

    await expect.element(card()).toHaveTextContent("This file is too large to display");
    expect(host.reads).toEqual([{ cwd: ROOT, path: "logs/big.log", maxBytes: 1024 * 1024 }]);
  });

  it("does nothing new on a touch screen", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Open [a.ts](src/a.ts).", host, { pointer: COARSE_POINTER });
    fakeTimers();

    await link("a.ts").hover();
    advance(10_000);
    expect(card().query()).toBeNull();
    expect(host.reads).toEqual([]);
    vi.useRealTimers();

    await link("a.ts").click();
    await expect.poll(() => opened.length).toBe(1);
  });

  it("shows no card for web links", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Visit [the site](https://example.com) today.", host);
    fakeTimers();

    await link("the site").hover();
    advance(10_000);

    expect(card().query()).toBeNull();
    expect(host.reads).toEqual([]);
  });

  it("shows no card on https-only text", async () => {
    const host = createHost({ "src/a.ts": { kind: "text", text: A_TS } });
    renderChat("Read [the docs](https://example.com/docs) or src/a.ts.", host, {
      destinations: "https",
    });

    fakeTimers();

    await link("the docs").hover();
    advance(10_000);
    await page.getByText("src/a.ts", { exact: false }).hover();
    advance(10_000);

    expect(card().query()).toBeNull();
    expect(host.reads).toEqual([]);
  });
});

function connectHostWithNameLookup() {
  seedSessionHosts([SERVER_ID]);
  const session = useSessionStore.getState();
  session.initializeSession(SERVER_ID, null);
  session.updateSessionServerInfo(SERVER_ID, {
    serverId: SERVER_ID,
    hostname: null,
    version: null,
    features: { fileNameLookup: true },
  });
  const { controllers } = getHostRuntimeStore() as unknown as {
    controllers: Map<
      string,
      { updateSnapshot: (patch: Pick<HostRuntimeSnapshot, "connectionStatus">) => void }
    >;
  };
  controllers.get(SERVER_ID)?.updateSnapshot({ connectionStatus: "online" });
  onTestFinished(() => {
    seedSessionHosts([]);
    session.clearSession(SERVER_ID);
  });
}

describe("links for names of files that the host found", () => {
  it("draws a name with a space as a link, and shows and opens that file", async () => {
    connectHostWithNameLookup();
    const host = createHost({
      "reports/Q3 budget.csv": { kind: "text", text: "month,total" },
      "docs/a.md": { kind: "text", text: "one" },
      "other/a.md": { kind: "text", text: "two" },
    });
    renderChat("Wrote `Q3 budget.csv`, not `Q4 budget.csv` or a.md.", host, {
      linkNamedFiles: true,
    });

    await expect.element(link("Q3 budget.csv")).toBeVisible();
    expect(page.getByRole("link").elements()).toHaveLength(1);
    expect(opened).toEqual([]);
    expect(host.reads).toEqual([]);

    await openCard("Q3 budget.csv");
    await expect.element(card()).toHaveTextContent("month,total");
    expect(host.reads.map((read) => read.path)).toEqual(["reports/Q3 budget.csv"]);

    await link("Q3 budget.csv").click();
    await expect.poll(() => opened.length).toBe(1);
    expect(opened[0]?.[0].path).toBe("/repo/reports/Q3 budget.csv");
    expect(host.searches).toEqual([]);
  });

  it("keeps a folder a link, with a card that says it has no preview", async () => {
    connectHostWithNameLookup();
    const host = createHost({ "packages/app/a.ts": { kind: "text", text: "one" } });
    renderChat("Look in `./packages/app`, not in `./packages/gone`.", host, {
      linkNamedFiles: true,
    });

    await expect.element(link("./packages/app")).toBeVisible();
    expect(page.getByRole("link").elements()).toHaveLength(1);
    await openCard("./packages/app");
    await expect.element(card()).toHaveTextContent("No preview available");
    expect(host.reads).toEqual([]);

    await link("./packages/app").click();
    await expect.poll(() => opened.length).toBe(1);
    expect(opened[0]?.[0].path).toBe("/repo/packages/app");
    expect(toast.show).not.toHaveBeenCalled();
  });
});
