import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { AgentAttachment } from "@getpaseo/protocol/messages";
import type { MeasuredWidthReader } from "@/hooks/use-measured-width";
import { getAgentAttachmentPillContent } from "@/attachments/attachment-pill-content";
import { getSentFile } from "@/attachments/sent-file";
import { getSentWorkspaceFileSubtitle } from "@/attachments/workspace-file";
import { useDaemonUploadedImages } from "@/attachments/use-daemon-uploaded-image";
import { CompactAttachments, type AttachmentEntry } from "@/components/compact-attachments";
import { contentEntry, fileKind, imageEntry } from "@/components/compact-attachments/entries";
import type { DaemonUploadedImageAttachment, UserMessageImageAttachment } from "@/types/stream";
import type { WorkspaceFileLocation } from "@/workspace/file-open";

function isDaemonUpload(image: UserMessageImageAttachment): image is DaemonUploadedImageAttachment {
  return image.storageType === "daemon-upload";
}

/** A sent message's images and attachments: see `CompactAttachments`. */
export function CompactMessageAttachments({
  images,
  attachments,
  client,
  serverId,
  workspaceRoot = "",
  onOpenFile,
  room,
}: {
  images: readonly UserMessageImageAttachment[];
  attachments: readonly AgentAttachment[];
  client?: DaemonClient | null;
  serverId?: string;
  /** The chat's folder, which the path of a sent workspace file starts from. */
  workspaceRoot?: string;
  onOpenFile?: (file: WorkspaceFileLocation) => void;
  /** The room the line has inside the message's bubble. */
  room: MeasuredWidthReader;
}) {
  const { t } = useTranslation();
  const uploads = useMemo(() => images.filter(isDaemonUpload), [images]);
  const downloaded = useDaemonUploadedImages({ images: uploads, client, serverId });
  const entries = useMemo(() => {
    const downloadedById = new Map(uploads.map((upload, i) => [upload.id, downloaded[i]]));
    const openLabel = t("composer.attachments.openImage");
    const untitled = t("composer.attachments.untitledImage");
    const imageEntries = images.map((image): AttachmentEntry => {
      const metadata = isDaemonUpload(image) ? (downloadedById.get(image.id) ?? null) : image;
      return imageEntry({
        key: `image:${image.id}`,
        metadata,
        fileName: image.fileName,
        mimeType: image.mimeType,
        untitled,
        open: metadata ? { type: "image", metadata } : null,
        openLabel,
        onRemove: null,
        removeLabel: "",
      });
    });
    const attachmentEntries = attachments.map((attachment, index) =>
      sentAttachmentEntry({ attachment, index, t, workspaceRoot, onOpenFile }),
    );
    return [...imageEntries, ...attachmentEntries];
  }, [attachments, downloaded, images, onOpenFile, t, uploads, workspaceRoot]);
  return <CompactAttachments entries={entries} room={room} />;
}

function sentAttachmentEntry({
  attachment,
  index,
  t,
  workspaceRoot,
  onOpenFile,
}: {
  attachment: AgentAttachment;
  index: number;
  t: TFunction;
  workspaceRoot: string;
  onOpenFile?: (file: WorkspaceFileLocation) => void;
}): AttachmentEntry {
  const pill = getAgentAttachmentPillContent(attachment, t);
  const key = `${attachment.type}:${"number" in attachment ? attachment.number : index}`;
  // A workspace file reads as it did in the draft: its type, with its path for the list.
  const path = attachment.type === "text" ? getSentWorkspaceFileSubtitle(attachment) : null;
  const file = onOpenFile ? getSentFile(attachment, workspaceRoot) : null;
  const action = {
    open: file && onOpenFile ? { type: "call" as const, run: () => onOpenFile(file) } : null,
    // A press opens the file instead of listing its path, so the label carries the path.
    openLabel: file ? `${t("message.actions.openFile")}: ${path ?? pill.title}` : pill.title,
    onRemove: null,
    removeLabel: "",
  };
  if (path) {
    const kind = fileKind(pill.title);
    const type = kind.type === "file" ? kind.fileType : "";
    return contentEntry({ key, content: { ...pill, subtitle: path }, type, kind, ...action });
  }
  if (attachment.type === "text") {
    const type = attachment.externalResource?.identifier.trim();
    return contentEntry({ key, content: pill, type, ...action });
  }
  const kind =
    attachment.type === "uploaded_file"
      ? fileKind(pill.title, pill.subtitle)
      : { type: "other" as const, name: pill.title };
  return contentEntry({ key, content: pill, kind, ...action });
}
