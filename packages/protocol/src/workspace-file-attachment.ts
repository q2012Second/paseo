import type { AgentAttachment, WorkspaceFileReference } from "./messages.js";

type TextAttachment = Extract<AgentAttachment, { type: "text" }>;

function lastSegment(path: string): string {
  return path.split("/").at(-1) ?? path;
}

export function writeWorkspaceFileAttachment(file: WorkspaceFileReference): TextAttachment {
  const lines =
    file.startLine !== undefined && file.endLine !== undefined
      ? `\nLines: ${file.startLine}-${file.endLine}`
      : "";
  return {
    type: "text",
    mimeType: "text/plain",
    title: lastSegment(file.path),
    text: `Workspace file: ${file.path}${lines}`,
  };
}

/**
 * The workspace file a sent text attachment names. Null for any other text attachment.
 *
 * The wire has no kind for a workspace file: it is a plain `text` attachment, which browser
 * elements, pull request context, chat history and plugin resources are too. So this reads back
 * only the exact shape `writeWorkspaceFileAttachment` writes, with the file's name as the title
 * and nothing marking it as another kind of text. Any sender can write that shape, so its path is
 * not to be trusted.
 */
export function readWorkspaceFileAttachment(
  attachment: TextAttachment,
): WorkspaceFileReference | null {
  if (attachment.externalResource || attachment.contextKind) return null;
  const match = /^Workspace file: (.+?)(?:\nLines: (\d+)-(\d+))?$/.exec(attachment.text);
  if (!match) return null;
  const [, path, start, end] = match;
  if (attachment.title !== lastSegment(path)) return null;
  if (start === undefined) return { path };
  const startLine = Number(start);
  const endLine = Number(end);
  // A reference is a wire value, and its schema refuses any other number.
  if (startLine < 1 || endLine < startLine || !Number.isSafeInteger(endLine)) return null;
  return { path, startLine, endLine };
}
