import { isWeb } from "@/constants/platform";
import { generateMessageId } from "@/types/stream";
import { createDictationRecordingLocks } from "./locks";
import { DictationRecordings } from "./recordings";
import { createDictationRecordingStore } from "./store";

export const dictationRecordings = new DictationRecordings(
  createDictationRecordingStore(),
  createDictationRecordingLocks(),
  { now: Date.now, createId: generateMessageId },
);

if (isWeb && typeof window !== "undefined") {
  // Another window can keep, transcribe or delete recordings while this one is in the background.
  window.addEventListener("focus", () => void dictationRecordings.refresh());
}
