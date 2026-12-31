import type { AgentAttachment } from "@getpaseo/protocol/messages";
import type {
  UserComposerAttachment,
  WorkspaceFileComposerAttachment,
  WorkspaceFileSelection,
} from "./types";

interface CreateWorkspaceFileAttachmentInput {
  path: string;
  selection?: WorkspaceFileSelection;
}

function normalizePath(path: string): string {
  return path.trim().replace(/^\.\//, "");
}

export function isWorkspaceFileComposerAttachment(
  value: unknown,
): value is WorkspaceFileComposerAttachment {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (
    record.kind !== "workspace_file" ||
    typeof record.path !== "string" ||
    record.path.trim().length === 0
  ) {
    return false;
  }
  const selection = record.selection;
  if (!selection || typeof selection !== "object") {
    return false;
  }
  const { kind, startLine, endLine } = selection as Record<string, unknown>;
  if (kind === "whole_file") {
    return true;
  }
  return (
    kind === "line_range" &&
    typeof startLine === "number" &&
    Number.isInteger(startLine) &&
    typeof endLine === "number" &&
    Number.isInteger(endLine) &&
    startLine > 0 &&
    endLine >= startLine
  );
}

export function createWorkspaceFileAttachment({
  path,
  selection = { kind: "whole_file" },
}: CreateWorkspaceFileAttachmentInput): WorkspaceFileComposerAttachment {
  return {
    kind: "workspace_file",
    path: normalizePath(path),
    selection,
  };
}

export function getWorkspaceFileAttachmentKey(attachment: WorkspaceFileComposerAttachment): string {
  const selection = attachment.selection;
  const selectionKey =
    selection.kind === "whole_file"
      ? selection.kind
      : `${selection.kind}:${selection.startLine}-${selection.endLine}`;
  return `${normalizePath(attachment.path)}:${selectionKey}`;
}

export function appendWorkspaceFileAttachment(
  current: UserComposerAttachment[],
  attachment: WorkspaceFileComposerAttachment,
): UserComposerAttachment[] {
  const attachmentKey = getWorkspaceFileAttachmentKey(attachment);
  const alreadyAttached = current.some(
    (candidate) =>
      candidate.kind === "workspace_file" &&
      getWorkspaceFileAttachmentKey(candidate) === attachmentKey,
  );
  return alreadyAttached ? current : [...current, attachment];
}

export function workspaceFileAttachmentToAgentAttachment(
  attachment: WorkspaceFileComposerAttachment,
): Extract<AgentAttachment, { type: "text" }> {
  const fileName = attachment.path.split("/").pop() ?? attachment.path;
  const lines =
    attachment.selection.kind === "line_range"
      ? `\nLines: ${attachment.selection.startLine}-${attachment.selection.endLine}`
      : "";
  return {
    type: "text",
    mimeType: "text/plain",
    title: fileName,
    text: `Workspace file: ${attachment.path}${lines}`,
  };
}

/**
 * The workspace file a sent text attachment names. Null for any other text attachment.
 *
 * The wire has no kind for a workspace file: it is a plain `text` attachment, which browser
 * elements, pull request context, chat history and plugin resources are too. So this reads back
 * only the exact shape `workspaceFileAttachmentToAgentAttachment` writes, with the file's name as
 * the title and nothing marking it as another kind of text. Any sender can write that shape, so
 * its path is not to be trusted: `getSentFile` decides whether it may be opened.
 */
export function readSentWorkspaceFile(
  attachment: Extract<AgentAttachment, { type: "text" }>,
): WorkspaceFileComposerAttachment | null {
  if (attachment.externalResource || attachment.contextKind) return null;
  const match = /^Workspace file: (.+?)(?:\nLines: (\d+)-(\d+))?$/.exec(attachment.text);
  if (!match) return null;
  const [, path, startLine, endLine] = match;
  if (attachment.title !== path.split("/").pop()) return null;
  return {
    kind: "workspace_file",
    path,
    selection: startLine
      ? { kind: "line_range", startLine: Number(startLine), endLine: Number(endLine) }
      : { kind: "whole_file" },
  };
}

/** What a sent workspace file says about itself, as the draft's chip does. */
export function getSentWorkspaceFileSubtitle(
  attachment: Extract<AgentAttachment, { type: "text" }>,
): string | null {
  const file = readSentWorkspaceFile(attachment);
  return file && getWorkspaceFileAttachmentSubtitle(file);
}

export function getWorkspaceFileAttachmentSubtitle(
  attachment: WorkspaceFileComposerAttachment,
): string {
  if (attachment.selection.kind === "whole_file") {
    return attachment.path;
  }
  return `${attachment.path} · ${attachment.selection.startLine}-${attachment.selection.endLine}`;
}
