import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { AssistantFileLinkInspection } from "@/assistant-file-links";
import { isRasterImagePath } from "@/attachments/file-types";
import type { MarkedLineRange } from "@/components/highlighted-content";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { decodeUtf8 } from "@/utils/decode-utf8";

// A hover card must never stall the chat: the host refuses a larger file before it reads it, and
// the card renders at most this many lines of at most this many characters. A minified file is one
// long line, which the browser would lay out whole.
export const MAX_PREVIEW_TEXT_BYTES = 1024 * 1024;
export const MAX_PREVIEW_IMAGE_BYTES = 10 * 1024 * 1024;
export const PREVIEW_WINDOW_LINES = 500;
export const MAX_PREVIEW_LINE_CHARS = 2000;

export type FileLinkPreviewMessage = "notFound" | "folder" | "tooLarge" | "binary" | "failed";

export type FileLinkPreview =
  | {
      kind: "text";
      path: string;
      /** 1-based number of `lines[0]`. */
      firstLine: number;
      lines: string[];
      totalLines: number;
      /** The lines the link names, when it names any inside the file. */
      mark: MarkedLineRange | null;
    }
  | { kind: "image"; path: string; bytes: Uint8Array; mime: string }
  | { kind: "message"; path: string | null; reason: FileLinkPreviewMessage };

export type FileLinkPreviewClient = Pick<DaemonClient, "readFileConditional">;

/** Reads what a file link names for its hover card. Every failure becomes a message. */
export async function loadFileLinkPreview(input: {
  inspection: AssistantFileLinkInspection | null;
  workspaceRoot: string | undefined;
  client: FileLinkPreviewClient;
}): Promise<FileLinkPreview> {
  const { inspection } = input;
  if (inspection?.kind !== "path") return { kind: "message", path: null, reason: "notFound" };
  let path = inspection.written.path;
  try {
    const found = await inspection.lookup();
    if (!found) return { kind: "message", path, reason: "notFound" };
    path = found.path;
    if (found.kind === "directory") return { kind: "message", path, reason: "folder" };
    const target = resolveFilePreviewReadTarget({ path, workspaceRoot: input.workspaceRoot });
    if (!target) return { kind: "message", path, reason: "failed" };
    const maxBytes = isRasterImagePath(path) ? MAX_PREVIEW_IMAGE_BYTES : MAX_PREVIEW_TEXT_BYTES;
    const file = await input.client.readFileConditional(target.cwd, target.path, { maxBytes });
    if (file.status !== "modified") return { kind: "message", path, reason: "failed" };
    if (file.kind === "image") return { kind: "image", path, bytes: file.bytes, mime: file.mime };
    if (file.kind === "binary") return { kind: "message", path, reason: "binary" };
    return textPreview(path, decodeUtf8(file.bytes), found.lineStart, found.lineEnd);
  } catch (error) {
    return { kind: "message", path, reason: readFailureReason(error) };
  }
}

// The host sends a read failure as text only.
function readFailureReason(error: unknown): FileLinkPreviewMessage {
  const message = error instanceof Error ? error.message : String(error);
  if (/too large/i.test(message)) return "tooLarge";
  if (/not a file|EISDIR/i.test(message)) return "folder";
  if (/ENOENT|no such file|not found/i.test(message)) return "notFound";
  return "failed";
}

function textPreview(
  path: string,
  text: string,
  lineStart: number | undefined,
  lineEnd: number | undefined,
): FileLinkPreview {
  const allLines = text.split(/\r?\n/);
  // A final newline ends the last line; it does not start another.
  if (allLines.length > 1 && allLines[allLines.length - 1] === "") allLines.pop();
  const totalLines = allLines.length;
  const hasMark = lineStart !== undefined && lineStart <= totalLines;
  const centred = hasMark ? lineStart - PREVIEW_WINDOW_LINES / 2 : 1;
  const firstLine = Math.max(1, Math.min(centred, totalLines - PREVIEW_WINDOW_LINES + 1));
  const lines = allLines
    .slice(firstLine - 1, firstLine - 1 + PREVIEW_WINDOW_LINES)
    .map((line) => line.slice(0, MAX_PREVIEW_LINE_CHARS));
  const mark = hasMark
    ? { start: lineStart, end: Math.min(totalLines, Math.max(lineStart, lineEnd ?? lineStart)) }
    : null;
  return { kind: "text", path, firstLine, lines, totalLines, mark };
}
