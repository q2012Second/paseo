import { createContext } from "react";
import type { LinkPressEvent } from "react-native-enriched-markdown";
import type { AssistantFileLinkSource } from "@/assistant-file-links";
import type { FileLinkPreview } from "./file-link-preview-load";

/** Hover previews for the file links of one rendered Markdown part. */
export interface MarkdownLinkPreview {
  /** The host and workspace the links resolve against; one file reads differently in another. */
  serverId: string | undefined;
  workspaceRoot: string | undefined;
  /** The folder a relative link resolves against, when the Markdown is a file in the workspace. */
  relativePathBase: string | undefined;
  /** The file a click on the link opens, or null when it opens none. */
  sourceOf(link: LinkPressEvent): AssistantFileLinkSource | null;
  /** Whether the read is an image, known before the read, so the card can drop its bytes. */
  isImage(source: AssistantFileLinkSource): boolean;
  /**
   * Reads that file for its card. The card renders in a portal, where the chat's file-link context
   * is out of reach, so the read is bound here. It never rejects: a failure is a message.
   */
  read(source: AssistantFileLinkSource): Promise<FileLinkPreview>;
}

export const MarkdownLinkPreviewContext = createContext<MarkdownLinkPreview | null>(null);
