import { AttachmentRefusedError } from "@/attachments/refused-error";
import type { SelectedFile } from "@/attachments/selected-file";
import {
  persistAttachmentFromBlob,
  persistAttachmentFromDataUrl,
  persistAttachmentFromFileUri,
  type ImageUploadClient,
} from "@/attachments/service";
import { persistPickedImage, uploadFileAttachment } from "@/composer/actions";
import { readClipboardImage, type ClipboardImageReader } from "@/composer/clipboard-image";
import type { PickedImage } from "@/hooks/picked-image";
import { i18n } from "@/i18n/i18next";
import type { AttachmentTask } from "./pending";

const imagePersister = {
  persistFromBlob: persistAttachmentFromBlob,
  persistFromDataUrl: persistAttachmentFromDataUrl,
  persistFromFileUri: persistAttachmentFromFileUri,
};

export function imageTask({ fileName, read }: PickedImage): AttachmentTask {
  return {
    kind: "image",
    fileName: fileName ?? i18n.t("composer.attachments.untitledImage"),
    attach: async () => ({
      kind: "image",
      metadata: await persistPickedImage({ picked: await read(), persister: imagePersister }),
    }),
  };
}

/** Pending from the press on, because a phone can take a moment to hand the image over. */
export function clipboardImageTask(clipboard: ClipboardImageReader): AttachmentTask {
  return imageTask({
    fileName: "clipboard.png",
    read: async () => {
      const image = await readClipboardImage(clipboard);
      if (!image) throw new AttachmentRefusedError(i18n.t("composer.errors.noClipboardImage"));
      return image;
    },
  });
}

export function fileTask(input: {
  /** Null while the host is away: only the host can hold a file. */
  client: ImageUploadClient | null;
  file: SelectedFile;
}): AttachmentTask {
  const { client, file } = input;
  return {
    kind: "file",
    fileName: file.fileName,
    attach: async () => {
      if (!client) {
        throw new AttachmentRefusedError(i18n.t("common.errors.daemonClientDisconnected"));
      }
      return uploadFileAttachment({ client, file });
    },
  };
}
