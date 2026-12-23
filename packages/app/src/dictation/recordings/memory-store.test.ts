import { createMemoryDictationRecordingStore } from "./memory-store";
import { runDictationRecordingStoreContract } from "./store.contract";

runDictationRecordingStoreContract("In-memory", createMemoryDictationRecordingStore);
