import {
  isExternalHref,
  normalizePathToken,
  parseInlinePathToken,
  parseLineFragment,
} from "./parse";

/** A file name, or a path relative to the workspace, that text shows. */
export interface FileNameReference {
  name: string;
  lineStart?: number;
  lineEnd?: number;
}

/** The longest name a host accepts in a lookup. */
const MAX_NAME_LENGTH = 1_024;
const SHELL_OR_URL_CHARACTERS = /[*?<>|]/;
const DOT_FILE = /^\.[a-z0-9_][\w.-]*$/i;
// An ending holds a letter, so versions such as `v1.2.3` are not names.
const NAME_WITH_ENDING = /\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,10}$/i;
// `#` also occurs in names such as `C# notes.md`. It starts a fragment only after a whole name.
const FRAGMENT = /^(.*\.[a-z0-9]{1,10}|.*[^\s#](?=#L\d))(#[^\s#/]*)$/i;

/**
 * Reads text as a file name for a host lookup, or null when it cannot be one. Any ending counts:
 * the host decides whether the file exists.
 */
export function readFileName(text: string): FileNameReference | null {
  const token = normalizePathToken(text);
  if (!token || token.includes("\0")) return null;
  if (SHELL_OR_URL_CHARACTERS.test(token) || isExternalHref(token)) return null;

  const fragment = FRAGMENT.exec(token);
  const beforeFragment = fragment?.[1] ?? token;
  const fragmentLines = parseLineFragment(fragment?.[2] ?? "");
  if (!fragmentLines) return null;

  const marked = parseInlinePathToken(beforeFragment);
  const name = marked?.path ?? beforeFragment;
  if (!isNameOrRelativePath(name)) return null;
  const { lineStart, lineEnd } = marked ?? fragmentLines;
  return { name, lineStart, lineEnd };
}

function isNameOrRelativePath(name: string): boolean {
  // A colon that is left is a drive letter or a malformed line marker.
  if (name.length > MAX_NAME_LENGTH || name.includes(":")) return false;
  const segments = name.split("/");
  const last = segments.at(-1);
  if (!last || last === "." || !segments[0] || segments[0] === "~" || segments.includes("..")) {
    return false;
  }
  return segments.length > 1 || DOT_FILE.test(last) || NAME_WITH_ENDING.test(last);
}
