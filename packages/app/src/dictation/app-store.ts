import { outputMute } from "@/audio/output-mute";
import { saveLocalFile } from "@/utils/save-local-file";
import { appendTranscriptToDraft, isDraftReachable, subscribeHostClient } from "./app-bindings";
import { createDictationAudioSource } from "./audio-source";
import { dictationRecordings } from "./recordings/instance";
import { createDictationStore } from "./store";

/** The dictations of this app. */
export const dictationStore = createDictationStore({
  createAudioSource: (config) => createDictationAudioSource(config),
  outputMute,
  saveLocalFile: (file) => saveLocalFile(file),
  subscribeHostClient,
  recordings: dictationRecordings,
  isDraftReachable,
  appendToDraft: appendTranscriptToDraft,
});
