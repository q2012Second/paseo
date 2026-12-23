import { Buffer } from "buffer";
import type { DictationSegment } from "./types";

/** The raw audio of a recording in one piece, for playback. */
export function joinPcmSegments(segments: readonly DictationSegment[]): ArrayBuffer {
  const parts = segments.map((segment) => Buffer.from(segment.audio, "base64"));
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined.buffer;
}
