import type { DictationRecordingMeta, DictationRecordingStore, DictationSegment } from "./types";

export function createMemoryDictationRecordingStore(): DictationRecordingStore {
  const recordings = new Map<string, DictationRecordingMeta>();
  const segmentsByRecording = new Map<string, Map<number, string>>();

  async function list(): Promise<DictationRecordingMeta[]> {
    return Array.from(recordings.values(), (meta) => ({ ...meta }));
  }

  async function append(
    meta: DictationRecordingMeta,
    segments: readonly DictationSegment[],
  ): Promise<void> {
    recordings.set(meta.id, { ...meta });
    const stored = segmentsByRecording.get(meta.id) ?? new Map<number, string>();
    for (const segment of segments) stored.set(segment.seq, segment.audio);
    segmentsByRecording.set(meta.id, stored);
  }

  async function readSegments(id: string): Promise<DictationSegment[]> {
    return Array.from(segmentsByRecording.get(id) ?? [], ([seq, audio]) => ({ seq, audio })).sort(
      (left, right) => left.seq - right.seq,
    );
  }

  async function remove(id: string): Promise<void> {
    recordings.delete(id);
    segmentsByRecording.delete(id);
  }

  return { list, append, readSegments, remove };
}
