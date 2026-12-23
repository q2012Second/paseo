import { Buffer } from "buffer";
import { describe, expect, it } from "vitest";
import { joinPcmSegments } from "./pcm";

describe("recorded audio for playback", () => {
  it("joins the segments in order without a gap", () => {
    const segments = [[1, 2], [3], [4, 5, 6]].map((bytes, seq) => ({
      seq,
      audio: Buffer.from(bytes).toString("base64"),
    }));
    expect(Array.from(new Uint8Array(joinPcmSegments(segments)))).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
