import { createMemoryDictationRecordingLocks } from "./memory-locks";
import type { DictationRecordingHold, DictationRecordingLocks, LockedRun } from "./types";

const LOCK_PREFIX = "paseo-dictation-recording:";

// The browser frees a Web Lock when its window dies, so a crash never leaves a recording locked.
/** @package Test seam for the lock manager of another window. */
export function createWebDictationRecordingLocks(manager: LockManager): DictationRecordingLocks {
  function hold(id: string): DictationRecordingHold {
    let markGranted: () => void = () => undefined;
    let endHold: () => void = () => undefined;
    const granted = new Promise<void>((resolve) => {
      markGranted = resolve;
    });
    const holdEnded = new Promise<void>((resolve) => {
      endHold = resolve;
    });

    async function holdUntilReleased(): Promise<void> {
      try {
        await manager.request(LOCK_PREFIX + id, () => {
          markGranted();
          return holdEnded;
        });
      } catch (error) {
        console.error("[DictationRecordings] Failed to lock a recording", error);
        markGranted();
      }
    }

    const freed = holdUntilReleased();
    return {
      granted,
      release() {
        endHold();
        return freed;
      },
    };
  }

  function runIfFree<Value>(id: string, task: () => Promise<Value>): Promise<LockedRun<Value>> {
    return manager.request(
      LOCK_PREFIX + id,
      { ifAvailable: true },
      async (lock): Promise<LockedRun<Value>> => {
        if (!lock) return { ran: false };
        return { ran: true, value: await task() };
      },
    );
  }

  async function listHeld(): Promise<ReadonlySet<string>> {
    const { held = [] } = await manager.query();
    const ids = new Set<string>();
    for (const { name } of held) {
      if (name?.startsWith(LOCK_PREFIX)) ids.add(name.slice(LOCK_PREFIX.length));
    }
    return ids;
  }

  return { hold, runIfFree, listHeld };
}

export function createDictationRecordingLocks(): DictationRecordingLocks {
  // The API exists only in a secure context. Over plain http each window sees its own locks only.
  if (typeof navigator === "undefined" || !("locks" in navigator)) {
    return createMemoryDictationRecordingLocks();
  }
  return createWebDictationRecordingLocks(navigator.locks);
}
