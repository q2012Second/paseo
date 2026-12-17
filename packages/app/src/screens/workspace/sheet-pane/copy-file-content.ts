import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { FilePreviewReadTarget } from "@/file-explorer/preview-target";
import { decodeUtf8 } from "@/utils/decode-utf8";

// The file panel reads without a limit; a clipboard needs one.
export const MAX_COPY_BYTES = 2 * 1024 * 1024;

const NON_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "gif",
  "jpeg",
  "jpg",
  "pdf",
  "png",
  // The host reads svg as an image, and the card opens it in the image panel.
  "svg",
  "webp",
]);

/** Whether a file's content can go to the clipboard as text, judged by its name. */
export function canCopyFileContent(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot <= 0 || !NON_TEXT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export type CopyFileContentResult = "copied" | "failed";

/**
 * Reads a workspace file and writes its text to the clipboard. A binary file, or one over
 * `MAX_COPY_BYTES` (the host refuses the read), fails.
 */
export async function copyFileContent(input: {
  client: Pick<DaemonClient, "readFile"> | null;
  target: FilePreviewReadTarget | null;
  writeText: (text: string) => Promise<unknown>;
}): Promise<CopyFileContentResult> {
  const { client, target } = input;
  if (!client || !target) return "failed";
  try {
    const file = await client.readFile(target.cwd, target.path, undefined, MAX_COPY_BYTES);
    if (file.kind !== "text") return "failed";
    await input.writeText(decodeUtf8(file.bytes));
  } catch {
    // The host sends a read failure as text only, so every one gets the same toast.
    return "failed";
  }
  return "copied";
}
