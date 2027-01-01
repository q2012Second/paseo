import type { AgentAttachment } from "@getpaseo/protocol/messages";
import {
  readWorkspaceFileAttachment,
  writeWorkspaceFileAttachment,
} from "@getpaseo/protocol/workspace-file-attachment";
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
  const { path, selection } = attachment;
  return writeWorkspaceFileAttachment(
    selection.kind === "line_range"
      ? { path, startLine: selection.startLine, endLine: selection.endLine }
      : { path },
  );
}

/**
 * The workspace file a sent text attachment names. Null for any other text attachment. Its path is
 * not to be trusted: `getSentFile` decides whether it may be opened.
 */
export function readSentWorkspaceFile(
  attachment: Extract<AgentAttachment, { type: "text" }>,
): WorkspaceFileComposerAttachment | null {
  const file = readWorkspaceFileAttachment(attachment);
  if (!file) return null;
  const { path, startLine, endLine } = file;
  return {
    kind: "workspace_file",
    path,
    selection:
      startLine !== undefined && endLine !== undefined
        ? { kind: "line_range", startLine, endLine }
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
