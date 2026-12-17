import { describe, expect, it } from "vitest";
import type { FileReadResult } from "@getpaseo/client/internal/daemon-client";
import { canCopyFileContent, copyFileContent, MAX_COPY_BYTES } from "./copy-file-content";

const TARGET = { cwd: "/work/app", path: "src/notes.md" };

interface ReadCall {
  cwd: string;
  path: string;
  maxBytes: number | undefined;
}

/** A host that answers every read with `answer`, and records what was asked for. */
function fakeClient(answer: FileReadResult | Error) {
  const reads: ReadCall[] = [];
  return {
    reads,
    client: {
      async readFile(cwd: string, path: string, _requestId?: string, maxBytes?: number) {
        reads.push({ cwd, path, maxBytes });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

function file(kind: FileReadResult["kind"], text: string): FileReadResult {
  const bytes = new TextEncoder().encode(text);
  return {
    bytes,
    mime: kind === "text" ? "text/markdown" : "application/octet-stream",
    size: bytes.byteLength,
    path: TARGET.path,
    kind,
    modifiedAt: "2026-01-01T00:00:00.000Z",
  };
}

function clipboard() {
  const written: string[] = [];
  return {
    written,
    writeText: async (text: string) => {
      written.push(text);
    },
  };
}

describe("copyFileContent", () => {
  it("copies a text file, reading no more than the cap", async () => {
    const host = fakeClient(file("text", "# Notes\n"));
    const board = clipboard();

    const result = await copyFileContent({ client: host.client, target: TARGET, ...board });

    expect(result).toBe("copied");
    expect(board.written).toEqual(["# Notes\n"]);
    expect(host.reads).toEqual([{ ...TARGET, maxBytes: MAX_COPY_BYTES }]);
  });

  it.each(["binary", "image"] as const)("refuses a %s file", async (kind) => {
    const host = fakeClient(file(kind, "\u0000\u0001"));
    const board = clipboard();

    expect(await copyFileContent({ client: host.client, target: TARGET, ...board })).toBe("failed");
    expect(board.written).toEqual([]);
  });

  it("fails when the host refuses a file over the cap", async () => {
    const host = fakeClient(new Error("File is too large to display"));
    const board = clipboard();

    expect(await copyFileContent({ client: host.client, target: TARGET, ...board })).toBe("failed");
    expect(board.written).toEqual([]);
  });

  it("fails without a host or a path it can read", async () => {
    const host = fakeClient(file("text", "unused"));
    const board = clipboard();

    expect(await copyFileContent({ client: null, target: TARGET, ...board })).toBe("failed");
    expect(await copyFileContent({ client: host.client, target: null, ...board })).toBe("failed");
    expect(host.reads).toEqual([]);
  });
});

describe("canCopyFileContent", () => {
  it.each([
    ["src/notes.md", true],
    ["assets/icon.svg", false],
    ["Makefile", true],
    [".env", true],
    ["assets/shot.PNG", false],
    ["docs/spec.pdf", false],
    ["photos/cat.jpeg", false],
  ])("judges %s as copyable: %j", (path, expected) => {
    expect(canCopyFileContent(path)).toBe(expected);
  });
});
