import { describe, expect, it } from "vitest";
import type { ConditionalFileReadResult } from "@getpaseo/client/internal/daemon-client";
import type { AssistantFileLinkInspection, AssistantFileLinkPath } from "@/assistant-file-links";
import {
  loadFileLinkPreview,
  MAX_PREVIEW_IMAGE_BYTES,
  MAX_PREVIEW_LINE_CHARS,
  MAX_PREVIEW_TEXT_BYTES,
  PREVIEW_WINDOW_LINES,
  type FileLinkPreviewClient,
} from "./file-link-preview-load";

const ROOT = "/repo";
const THOUSAND_LINES = Array.from({ length: 1000 }, (_, index) => `line ${index + 1}`).join("\n");
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface StoredFile {
  bytes: Uint8Array;
  kind: "text" | "image" | "binary";
  mime: string;
}

/** A host holding made-up files; it refuses a read over `maxBytes` as the daemon does. */
function createHost(files: Record<string, StoredFile | Error>) {
  const reads: { cwd: string; path: string; maxBytes: number | undefined }[] = [];
  const client: FileLinkPreviewClient = {
    async readFileConditional(cwd, path, options): Promise<ConditionalFileReadResult> {
      reads.push({ cwd, path, maxBytes: options?.maxBytes });
      const file = files[path];
      if (!file) throw new Error(`ENOENT: no such file or directory, open '${cwd}/${path}'`);
      if (file instanceof Error) throw file;
      if (options?.maxBytes !== undefined && file.bytes.byteLength > options.maxBytes) {
        throw new Error("File is too large to display");
      }
      return {
        status: "modified",
        path,
        bytes: file.bytes,
        mime: file.mime,
        size: file.bytes.byteLength,
        kind: file.kind,
        modifiedAt: "2026-01-01T00:00:00.000Z",
      };
    },
  };
  return { client, reads };
}

function textFile(text: string): StoredFile {
  return { bytes: new TextEncoder().encode(text), kind: "text", mime: "text/plain" };
}

function inspectionOf(
  found: AssistantFileLinkPath | null | Error,
  written = "src/a.ts",
): AssistantFileLinkInspection {
  return {
    kind: "path",
    written: { path: written, kind: "file" },
    lookup: () => (found instanceof Error ? Promise.reject(found) : Promise.resolve(found)),
    reportNotFound: () => {
      throw new Error("A preview never reports a missing file");
    },
  };
}

function load(found: AssistantFileLinkPath | null | Error, host: ReturnType<typeof createHost>) {
  return loadFileLinkPreview({
    inspection: inspectionOf(found),
    workspaceRoot: ROOT,
    client: host.client,
  });
}

describe("loading a file link preview", () => {
  it("shows the first lines of a long file and counts them all", async () => {
    const host = createHost({ "src/a.ts": textFile(THOUSAND_LINES) });

    const preview = await load({ path: "src/a.ts", kind: "file" }, host);

    if (preview.kind !== "text") throw new Error(`Expected text, got ${preview.kind}`);
    expect(preview.firstLine).toBe(1);
    expect(preview.lines).toHaveLength(PREVIEW_WINDOW_LINES);
    expect(preview.lines[0]).toBe("line 1");
    expect(preview.totalLines).toBe(1000);
    expect(preview.mark).toBeNull();
    expect(host.reads).toEqual([{ cwd: ROOT, path: "src/a.ts", maxBytes: MAX_PREVIEW_TEXT_BYTES }]);
  });

  it.each([
    [120, 1],
    [600, 350],
    [990, 501],
  ])("centres a window on linked line %i", async (line, firstLine) => {
    const host = createHost({ "src/a.ts": textFile(THOUSAND_LINES) });

    const preview = await load({ path: "src/a.ts", kind: "file", lineStart: line }, host);

    if (preview.kind !== "text") throw new Error(`Expected text, got ${preview.kind}`);
    expect(preview.firstLine).toBe(firstLine);
    expect(preview.lines.length).toBeLessThanOrEqual(PREVIEW_WINDOW_LINES);
    expect(preview.lines[line - firstLine]).toBe(`line ${line}`);
    expect(preview.mark).toEqual({ start: line, end: line });
  });

  it("marks a line range and clamps it to the file", async () => {
    const host = createHost({ "src/a.ts": textFile("one\ntwo\nthree\n") });

    const range = await load({ path: "src/a.ts", kind: "file", lineStart: 2, lineEnd: 9 }, host);
    const past = await load({ path: "src/a.ts", kind: "file", lineStart: 40 }, host);

    expect(range).toMatchObject({ kind: "text", totalLines: 3, mark: { start: 2, end: 3 } });
    expect(past).toMatchObject({ kind: "text", firstLine: 1, mark: null });
  });

  it("cuts a minified line so the card never lays out the whole file as one line", async () => {
    const minified = "x".repeat(300_000);
    const host = createHost({ "dist/app.min.js": textFile(`${minified}\nshort`) });

    const preview = await load({ path: "dist/app.min.js", kind: "file" }, host);

    if (preview.kind !== "text") throw new Error(`Expected text, got ${preview.kind}`);
    expect(preview.lines.map((line) => line.length)).toEqual([MAX_PREVIEW_LINE_CHARS, 5]);
    expect(preview.totalLines).toBe(2);
  });

  it("reads an image as bytes under the image cap", async () => {
    const host = createHost({
      "assets/logo.png": { bytes: PNG_BYTES, kind: "image", mime: "image/png" },
    });

    const preview = await load({ path: "assets/logo.png", kind: "file" }, host);

    expect(preview).toEqual({
      kind: "image",
      path: "assets/logo.png",
      bytes: PNG_BYTES,
      mime: "image/png",
    });
    expect(host.reads[0]?.maxBytes).toBe(MAX_PREVIEW_IMAGE_BYTES);
  });

  it("names a file the host refuses as too large", async () => {
    const host = createHost({ "big.log": textFile("x".repeat(MAX_PREVIEW_TEXT_BYTES + 1)) });

    await expect(load({ path: "big.log", kind: "file" }, host)).resolves.toEqual({
      kind: "message",
      path: "big.log",
      reason: "tooLarge",
    });
  });

  it.each([
    ["no file matches the name", null, "notFound"],
    ["the link names a folder", { path: "src", kind: "directory" as const }, "folder"],
  ])("gives a message without reading when %s", async (_case, found, reason) => {
    const host = createHost({});

    const preview = await load(found, host);

    expect(preview).toMatchObject({ kind: "message", reason });
    expect(host.reads).toEqual([]);
  });

  it.each([
    ["the file is gone", {}, "notFound"],
    ["the path is a folder", { "src/a.ts": new Error("Requested path is not a file") }, "folder"],
    ["the read fails", { "src/a.ts": new Error("socket closed") }, "failed"],
    [
      "the file is binary",
      { "src/a.ts": { bytes: PNG_BYTES, kind: "binary", mime: "x" } },
      "binary",
    ],
  ] as const)("gives a message when %s", async (_case, files, reason) => {
    const host = createHost(files as Record<string, StoredFile | Error>);

    await expect(load({ path: "src/a.ts", kind: "file" }, host)).resolves.toMatchObject({
      kind: "message",
      reason,
    });
  });

  it("never throws when the lookup itself fails", async () => {
    const host = createHost({});

    await expect(load(new Error("lookup crashed"), host)).resolves.toEqual({
      kind: "message",
      path: "src/a.ts",
      reason: "failed",
    });
  });

  it("does not read a relative path without a workspace", async () => {
    const host = createHost({ "src/a.ts": textFile("one") });

    const preview = await loadFileLinkPreview({
      inspection: inspectionOf({ path: "src/a.ts", kind: "file" }),
      workspaceRoot: undefined,
      client: host.client,
    });

    expect(preview).toMatchObject({ kind: "message", reason: "failed" });
    expect(host.reads).toEqual([]);
  });
});
