import {
  normalizePickedImageAssets,
  type ExpoImagePickerAssetLike,
  type PickedImageAttachmentInput,
} from "@/hooks/image-attachment-picker";

/** An image the user chose. Reading it can take seconds: a phone converts camera photos first. */
export interface PickedImage {
  fileName: string | null;
  read(): Promise<PickedImageAttachmentInput>;
}

export function pickedImageFromAsset(asset: ExpoImagePickerAssetLike): PickedImage {
  return {
    fileName: asset.fileName ?? null,
    read: async () => {
      const [image] = await normalizePickedImageAssets([asset]);
      if (!image) throw new Error("The picked image could not be read.");
      return image;
    },
  };
}
