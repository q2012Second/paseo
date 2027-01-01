import { resolveRasterImageMimeType } from "@/attachments/file-types";

export interface ClipboardImageFile {
  file: File;
  mimeType: string;
}

/**
 * The raster images among pasted files, with the MIME type each is attached as. A file with no
 * MIME type is judged by its name, the same rule `isRasterImageFile` applies to the rest.
 */
export function collectImageFiles(files: readonly File[]): ClipboardImageFile[] {
  return files.flatMap((file) => {
    const mimeType = resolveRasterImageMimeType({ mimeType: file.type, path: file.name });
    return mimeType ? [{ file, mimeType }] : [];
  });
}
