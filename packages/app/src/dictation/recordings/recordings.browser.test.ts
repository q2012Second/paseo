import { expect, it, vi } from "vitest";
import { createWebDictationRecordingLocks } from "./locks.web";
import { DictationRecordingInUseError, DictationRecordings } from "./recordings";
import { createIndexedDbDictationRecordingStore } from "./store.web";

const SCOPE = { serverId: "server-a", scopeId: "agent-a" };

/** Real IndexedDB and real Web Locks, each side with its own objects, as two windows have. */
function openWindow(databaseName: string, manager: LockManager) {
  const locks = createWebDictationRecordingLocks(manager);
  const recordings = new DictationRecordings(
    createIndexedDbDictationRecordingStore(databaseName),
    locks,
    { now: Date.now, createId: () => crypto.randomUUID() },
  );
  recordings.subscribe(() => undefined);
  return { recordings, locks };
}

async function openFrame(): Promise<{ frame: HTMLIFrameElement; manager: LockManager }> {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const manager = frame.contentWindow?.navigator.locks;
  if (!manager) throw new Error("Expected a frame with Web Locks");
  return { frame, manager };
}

it("hides a live recording from another window until it is given up", async () => {
  const databaseName = `dictation-windows-${crypto.randomUUID()}`;
  const live = openWindow(databaseName, navigator.locks);
  const other = openWindow(databaseName, navigator.locks);
  const handle = live.recordings.begin({
    scope: SCOPE,
    format: "pcm",
    onStorageError: () => undefined,
  });
  handle.append("AAAA");
  const probe = createIndexedDbDictationRecordingStore(databaseName);
  await vi.waitFor(async () => expect(await probe.list()).toHaveLength(1));

  await other.recordings.refresh();
  expect(other.recordings.getSnapshot().unsent).toEqual([]);
  expect(await other.locks.runIfFree(handle.id, async () => "ran")).toEqual({ ran: false });

  handle.keep();
  await vi.waitFor(async () => expect((await other.locks.listHeld()).has(handle.id)).toBe(false));
  await other.recordings.refresh();
  expect(other.recordings.getSnapshot().unsent.map(({ id }) => id)).toEqual([handle.id]);

  const use = Promise.withResolvers<void>();
  const run = live.locks.runIfFree(handle.id, () => use.promise);
  await expect(other.recordings.remove(handle.id)).rejects.toBeInstanceOf(
    DictationRecordingInUseError,
  );
  use.resolve();
  await run;
});

it("frees the recording of a window that died", async () => {
  const databaseName = `dictation-windows-${crypto.randomUUID()}`;
  const { frame, manager } = await openFrame();
  const dying = openWindow(databaseName, manager);
  const survivor = openWindow(databaseName, navigator.locks);
  const handle = dying.recordings.begin({
    scope: SCOPE,
    format: "pcm",
    onStorageError: () => undefined,
  });
  handle.append("AAAA");
  const probe = createIndexedDbDictationRecordingStore(databaseName);
  await vi.waitFor(async () => expect(await probe.list()).toHaveLength(1));
  await survivor.recordings.refresh();
  expect(survivor.recordings.getSnapshot().unsent).toEqual([]);

  frame.remove();

  await vi.waitFor(async () => {
    await survivor.recordings.refresh();
    expect(survivor.recordings.getSnapshot().unsent.map(({ id }) => id)).toEqual([handle.id]);
  });
});
