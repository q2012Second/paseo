import { createMemoryDictationRecordingStore } from "./memory-store";
import type { DictationRecordingStore } from "./types";

// Native has no disk store for audio yet. A recording outlives its composer, not the app.
export function createDictationRecordingStore(): DictationRecordingStore {
  return createMemoryDictationRecordingStore();
}
