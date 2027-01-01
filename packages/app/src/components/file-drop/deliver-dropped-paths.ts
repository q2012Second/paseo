import type { DroppedPathItem, FileDropSink } from "./types";

export interface DroppedPathInput {
  path?: string;
  isDirectory?: boolean;
}

/**
 * Normalizes raw OS file-drop entries into typed `DroppedPathItem`s in a single pass,
 * skipping blank or missing paths.
 */
export function normalizeDroppedPaths(items: readonly DroppedPathInput[]): DroppedPathItem[] {
  const normalized: DroppedPathItem[] = [];
  for (const item of items) {
    if (typeof item.path !== "string" || item.path.trim().length === 0) {
      continue;
    }
    normalized.push(
      item.isDirectory === true
        ? { kind: "desktop-path", path: item.path, isDirectory: true }
        : { kind: "desktop-path", path: item.path },
    );
  }
  return normalized;
}

export function deliverDroppedPaths(input: {
  items: readonly DroppedPathItem[];
  sink: FileDropSink;
}): void {
  if (input.items.length > 0) {
    input.sink.onGenericFiles?.([...input.items]);
  }
}
