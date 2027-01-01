import {
  isRasterImageFile,
  isRasterImagePath,
  resolveRasterImageMimeType,
} from "@/attachments/file-types";
import { readDesktopFileBytes } from "@/attachments/read-desktop-file-bytes";
import {
  selectedFileFromDesktopPath,
  selectedFileFromWebFile,
  type SelectedFile,
} from "@/attachments/selected-file";
import { getFileNameFromPath } from "@/attachments/utils";
import type { DroppedItem } from "@/components/file-drop/types";
import type { PickedImage } from "@/hooks/picked-image";

interface DroppedAttachmentsRuntime {
  readDesktopFileBytes(path: string, maxBytes: number | null): Promise<Uint8Array>;
}

const defaultRuntime: DroppedAttachmentsRuntime = {
  readDesktopFileBytes,
};

export function pickedImageFromFile(file: File, mimeType: string): PickedImage {
  return {
    fileName: file.name,
    read: async () => ({ source: { kind: "blob", blob: file }, mimeType, fileName: file.name }),
  };
}

/** The raster images of a drop. `droppedItemsToSelectedFiles` gives the rest. */
export function droppedItemsToImages(items: DroppedItem[]): PickedImage[] {
  const images: PickedImage[] = [];

  for (const item of items) {
    if (item.kind === "web-file") {
      const { file } = item;
      const mimeType = resolveRasterImageMimeType({ mimeType: file.type, path: file.name });
      if (mimeType) images.push(pickedImageFromFile(file, mimeType));
      continue;
    }

    if (item.isDirectory) continue;
    const { path } = item;
    const mimeType = resolveRasterImageMimeType({ path });
    if (!mimeType) continue;
    const fileName = getFileNameFromPath(path);
    images.push({
      fileName,
      read: async () => ({ source: { kind: "file_uri", uri: path }, mimeType, fileName }),
    });
  }

  return images;
}

export function droppedItemsToSelectedFiles(
  items: DroppedItem[],
  runtime: DroppedAttachmentsRuntime = defaultRuntime,
): SelectedFile[] {
  const files: SelectedFile[] = [];

  for (const item of items) {
    if (item.kind === "web-file") {
      if (isRasterImageFile(item.file)) {
        continue;
      }
      files.push(selectedFileFromWebFile(item.file));
      continue;
    }

    if (item.isDirectory || isRasterImagePath(item.path)) {
      continue;
    }
    files.push(selectedFileFromDesktopPath(item.path, runtime.readDesktopFileBytes));
  }

  return files;
}
