import { describe, expect, it } from "vitest";
import type { DictationRecordingMeta, DictationRecordingStore, DictationSegment } from "./types";

export function recordingMeta(
  id: string,
  overrides: Partial<DictationRecordingMeta> = {},
): DictationRecordingMeta {
  return {
    id,
    serverId: "server-a",
    scopeId: "agent-a",
    format: "audio/pcm;rate=16000;bits=16",
    createdAt: 1_000,
    updatedAt: 2_000,
    segmentCount: 0,
    durationMs: 0,
    ...overrides,
  };
}

export function segments(count: number, label = "audio"): DictationSegment[] {
  return Array.from({ length: count }, (_, seq) => ({ seq, audio: `${label}-${seq}` }));
}

export function runDictationRecordingStoreContract(
  name: string,
  createStore: () => DictationRecordingStore,
): void {
  describe(`${name} dictation recording store`, () => {
    it("reads more than ten segments back in order and unchanged", async () => {
      const store = createStore();
      const expected = segments(12);
      const meta = recordingMeta("one", { segmentCount: 12 });
      await store.append(meta, expected.slice(6).toReversed());
      await store.append(meta, expected.slice(0, 6));

      expect(await store.readSegments("one")).toEqual(expected);
      expect(await store.list()).toEqual([meta]);
    });

    it("keeps the newest meta of a recording", async () => {
      const store = createStore();
      await store.append(recordingMeta("one", { segmentCount: 1 }), segments(1));
      const newest = recordingMeta("one", { segmentCount: 2, updatedAt: 3_000 });
      await store.append(newest, segments(2).slice(1));

      expect(await store.list()).toEqual([newest]);
      expect(await store.readSegments("one")).toEqual(segments(2));
    });

    it("removes the meta and all segments of one recording only", async () => {
      const store = createStore();
      const other = recordingMeta("one-more", { segmentCount: 2 });
      await store.append(recordingMeta("one", { segmentCount: 12 }), segments(12));
      await store.append(other, segments(2, "other"));

      await store.remove("one");

      expect(await store.list()).toEqual([other]);
      expect(await store.readSegments("one")).toEqual([]);
      expect(await store.readSegments("one-more")).toEqual(segments(2, "other"));
    });
  });
}
