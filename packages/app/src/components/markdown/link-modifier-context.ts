import { createContext, type MutableRefObject } from "react";

/**
 * Whether Command or Ctrl is held during the web link click being handled. The library drops the
 * mouse event before its press callback, so the link renderer records it around that call.
 */
export const MarkdownLinkModifierContext = createContext<MutableRefObject<boolean> | null>(null);
