import { resolveRasterImageMimeType } from "@/attachments/file-types";
import type { PromptLocalFile } from "@/rich-text";
import { pickedImageFromAsset, type PickedImage } from "@/hooks/picked-image";

export type NativePastedFile = PromptLocalFile;

export class UnsupportedPastedImageError extends Error {
  constructor(fileName: string) {
    super(`Unsupported pasted image '${fileName}'.`);
    this.name = "UnsupportedPastedImageError";
  }
}

export function pickedImageFromNativePaste(file: NativePastedFile): PickedImage {
  const { fileName, uri } = file;
  return {
    fileName,
    read: async () => {
      const mimeType = resolveRasterImageMimeType({ mimeType: file.type, path: fileName });
      if (!mimeType) {
        throw new UnsupportedPastedImageError(fileName);
      }
      if (mimeType === "image/heic" || mimeType === "image/heif") {
        return pickedImageFromAsset({ uri, mimeType, fileName }).read();
      }
      return { source: { kind: "file_uri", uri }, mimeType, fileName };
    },
  };
}
