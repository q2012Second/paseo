import type { AgentAttachment } from "@getpaseo/protocol/messages";
import { resolveWorkspaceFilePaths, type WorkspaceFileLocation } from "@/workspace/file-open";
import { readSentWorkspaceFile } from "./workspace-file";

const UPLOAD_ID = /^upload_[\w.-]+$/;
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
// A read from a network share makes a Windows host sign in there, so "//" and "\\" do not count.
const LOCAL_ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/])(?![\\/])/;

/**
 * The file a sent attachment opens, or null when it opens none.
 *
 * Any sender can write any path into an attachment. The host decides which files it may read, so
 * this only makes sure that the path is one Paseo writes and that the file tab reads that path and
 * no other.
 */
export function getSentFile(
  attachment: AgentAttachment,
  workspaceRoot: string,
): WorkspaceFileLocation | null {
  if (attachment.type === "uploaded_file") {
    return isStoredUpload(attachment) ? { path: attachment.path } : null;
  }
  if (attachment.type !== "text") return null;
  const file = readSentWorkspaceFile(attachment);
  const path = file && resolveSentPath(file.path, workspaceRoot);
  if (!path) return null;
  const { selection } = file;
  return selection.kind === "line_range"
    ? { path, lineStart: selection.startLine, lineEnd: selection.endLine }
    : { path };
}

/** Relative inside the chat's folder and absolute outside it, as chat links name their file tab. */
function resolveSentPath(sentPath: string, workspaceRoot: string): string | null {
  const isDrivePath = DRIVE_PATH.test(sentPath);
  if (isDrivePath && !DRIVE_PATH.test(workspaceRoot)) return null;
  // Only a drive path is written with "\". In any other path the file tab would read it as "/".
  const path = isDrivePath ? sentPath.replace(/\\/g, "/") : sentPath;
  const segments = path.split("/");
  if (path.includes("\\") || segments.includes("..")) return null;
  // "src/" and "src/." name a folder.
  if (["", "."].includes(segments[segments.length - 1])) return null;

  const resolved = resolveWorkspaceFilePaths({ path, workspaceRoot });
  if (!resolved) return null;
  const { absolutePath, relativePath } = resolved;
  const target = relativePath ?? absolutePath;
  // The file tab trims its path, and reads "~/x" from the home folder and "C:/x" from the drive.
  if (target !== target.trim()) return null;
  if (relativePath === null) return LOCAL_ABSOLUTE_PATH.test(absolutePath) ? absolutePath : null;
  return /^(?:~(?:\/|$)|[A-Za-z]:|\/)/.test(relativePath) ? null : relativePath;
}

/** Hosts keep their uploads in different places, so what comes before "uploads" is not checked. */
function isStoredUpload({
  id,
  fileName,
  path,
}: Extract<AgentAttachment, { type: "uploaded_file" }>): boolean {
  if (!UPLOAD_ID.test(id) || !LOCAL_ABSOLUTE_PATH.test(path)) return false;
  // The file tab trims its path, so it would open another file.
  if (path !== path.trim()) return false;
  const segments = path.split(/[\\/]/);
  if (segments.includes("..")) return false;
  const [root, folder, name] = segments.slice(-3);
  return root === "uploads" && folder === id && name === fileName;
}
