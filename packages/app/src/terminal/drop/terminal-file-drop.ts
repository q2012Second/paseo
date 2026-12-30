import { getClientFilePath } from "@/attachments/client-file-path";
import { selectedFileFromDesktopPath } from "@/attachments/selected-file";
import type { DroppedItem } from "@/components/file-drop/types";
import type { DesktopHostBridge } from "@/desktop/host";
import { readTerminalFile, type TerminalFile } from "../file-paste";

async function readDesktopFile(path: string, maxBytes: number | null): Promise<TerminalFile> {
  const { fileName, mimeType, readBytes } = selectedFileFromDesktopPath(path);
  return { fileName, mimeType, bytes: await readBytes(maxBytes) };
}

/** Reads a file for upload, refusing one over `maxBytes` before loading it where it can. */
export type TerminalFileReader = (maxBytes: number | null) => Promise<TerminalFile | null>;

/** How a dropped item reaches the terminal. */
export type TerminalDropDelivery =
  | { kind: "path"; path: string }
  | { kind: "upload"; read: TerminalFileReader };

/**
 * A dropped file pastes its own path only when the host is the machine the file
 * sits on. Anywhere else the host cannot read the client's disk, so the bytes are
 * uploaded and the host path is pasted instead. The file's type plays no part.
 */
export function routeTerminalDrop(
  item: DroppedItem,
  input: { hostIsLocal: boolean; bridge: DesktopHostBridge | null },
): TerminalDropDelivery {
  if (item.kind === "desktop-path") {
    return input.hostIsLocal
      ? { kind: "path", path: item.path }
      : { kind: "upload", read: (maxBytes) => readDesktopFile(item.path, maxBytes) };
  }
  const clientPath = input.hostIsLocal ? getClientFilePath(item.file, input.bridge) : null;
  return clientPath
    ? { kind: "path", path: clientPath }
    : { kind: "upload", read: () => readTerminalFile(item.file) };
}
