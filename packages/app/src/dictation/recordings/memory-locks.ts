import type { DictationRecordingHold, DictationRecordingLocks, LockedRun } from "./types";

export function createMemoryDictationRecordingLocks(): DictationRecordingLocks {
  const held = new Set<string>();

  function hold(id: string): DictationRecordingHold {
    held.add(id);
    return {
      granted: Promise.resolve(),
      async release() {
        held.delete(id);
      },
    };
  }

  async function runIfFree<Value>(
    id: string,
    task: () => Promise<Value>,
  ): Promise<LockedRun<Value>> {
    if (held.has(id)) return { ran: false };
    held.add(id);
    try {
      return { ran: true, value: await task() };
    } finally {
      held.delete(id);
    }
  }

  async function listHeld(): Promise<ReadonlySet<string>> {
    return new Set(held);
  }

  return { hold, runIfFree, listHeld };
}
