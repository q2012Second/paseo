import { createMemoryDictationRecordingLocks } from "./memory-locks";
import type { DictationRecordingLocks } from "./types";

// A native app is one process, so locks in memory cover every reader.
export function createDictationRecordingLocks(): DictationRecordingLocks {
  return createMemoryDictationRecordingLocks();
}
