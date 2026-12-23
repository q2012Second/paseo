import { DictationStreamError } from "@getpaseo/client";
import { describe, expect, it, vi } from "vitest";
import { createDeferred, type Deferred } from "@/test-utils/deferred";
import { createFakeDictationDaemon } from "@/test-utils/fake-dictation-daemon";
import { createMemoryDictationRecordingLocks } from "./memory-locks";
import { createMemoryDictationRecordingStore } from "./memory-store";
import {
  DictationConnectionLostError,
  DictationEmptyTranscriptError,
  DictationRecordingIncompleteError,
  DictationRecordingInUseError,
  DictationRecordings,
  type DictationRecordingHandle,
} from "./recordings";
import { recordingMeta, segments } from "./store.contract";
import type { DictationRecordingLocks, DictationRecordingStore } from "./types";

const FORMAT = "audio/pcm;rate=16000;bits=16";
const SCOPE = { serverId: "server-a", scopeId: "agent-a" };
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY_MS;

/** The real in-memory store, with faults that a disk can have. */
class FaultyStore implements DictationRecordingStore {
  readonly inner = createMemoryDictationRecordingStore();
  failNextAppends = 0;
  failNextLists = 0;
  failNextRemoves = 0;
  appendCalls = 0;
  listGate: Promise<void> = Promise.resolve();

  async list() {
    if (this.failNextLists > 0) {
      this.failNextLists -= 1;
      throw new Error("The database is closed");
    }
    await this.listGate;
    return this.inner.list();
  }

  async append(...args: Parameters<DictationRecordingStore["append"]>) {
    this.appendCalls += 1;
    if (this.failNextAppends > 0) {
      this.failNextAppends -= 1;
      throw new Error("The disk is full");
    }
    await this.inner.append(...args);
  }

  readSegments(id: string) {
    return this.inner.readSegments(id);
  }

  async remove(id: string) {
    if (this.failNextRemoves > 0) {
      this.failNextRemoves -= 1;
      throw new Error("The disk is full");
    }
    await this.inner.remove(id);
  }
}

/** A host that answers "the text" until `answer` sets another result. */
function createHost() {
  let result = Promise.resolve("the text");
  const daemon = createFakeDictationDaemon({
    finishDictationStream: async (dictationId) => ({ dictationId, text: await result }),
  });
  return {
    daemon,
    client: daemon.client,
    sentAudio: () => daemon.chunkPayloads.map(({ audio }) => audio),
    answer: (next: Promise<string>) => {
      result = next;
    },
  };
}

let nextRecordingNumber = 0;

function setup(
  overrides: { store?: DictationRecordingStore; locks?: DictationRecordingLocks } = {},
) {
  const store = overrides.store ?? createMemoryDictationRecordingStore();
  const locks = overrides.locks ?? createMemoryDictationRecordingLocks();
  const storageErrors: unknown[] = [];
  const recordings = new DictationRecordings(store, locks, {
    now: () => NOW,
    createId: () => {
      nextRecordingNumber += 1;
      return `recording-${nextRecordingNumber}`;
    },
  });
  const begin = (scope = SCOPE): DictationRecordingHandle =>
    recordings.begin({
      scope,
      format: FORMAT,
      onStorageError: (error) => storageErrors.push(error),
    });
  return { recordings, store, locks, storageErrors, begin };
}

function unsentIds(recordings: DictationRecordings): string[] {
  return recordings.getSnapshot().unsent.map((recording) => recording.id);
}

/** Loads the way a screen does: with a subscription. */
async function load(recordings: DictationRecordings): Promise<void> {
  recordings.subscribe(() => undefined);
  await recordings.refresh();
}

async function keepRecording(
  target: ReturnType<typeof setup>,
  audio: readonly string[],
): Promise<string> {
  const handle = target.begin();
  for (const part of audio) handle.append(part);
  handle.keep();
  await vi.waitFor(async () => expect(await target.locks.listHeld()).not.toContain(handle.id));
  return handle.id;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("a recording and its owner", () => {
  it("leaves nothing behind when no audio arrived", async () => {
    const store = new FaultyStore();
    const { recordings, locks, begin } = setup({ store });
    const handle = begin();
    handle.keep();
    await settle();

    expect(unsentIds(recordings)).toEqual([]);
    expect(store.appendCalls).toBe(0);
    expect(await locks.listHeld()).toEqual(new Set());
  });

  it("is unsent only after its owner gave it up", async () => {
    const store = new FaultyStore();
    const { recordings, begin } = setup({ store });
    const gate = createDeferred();
    store.listGate = gate.promise;
    recordings.subscribe(() => undefined);
    const handle = begin();
    handle.append("AAAA");
    await vi.waitFor(async () => expect(await store.inner.list()).toHaveLength(1));
    gate.resolve();
    await recordings.refresh();

    expect(unsentIds(recordings)).toEqual([]);

    handle.keep();
    expect(unsentIds(recordings)).toEqual([handle.id]);
  });

  it("is kept however short it is, with its length", async () => {
    const target = setup();
    const halfSecond = btoa("\0".repeat(16_000));
    const id = await keepRecording(target, [halfSecond]);

    expect(target.recordings.getSnapshot().unsent).toEqual([
      expect.objectContaining({
        ...SCOPE,
        id,
        segmentCount: 1,
        durationMs: 500,
        transcribing: false,
      }),
    ]);
  });

  it("does not come back through a late part after it was discarded", async () => {
    const { recordings, store, locks, begin } = setup();
    const handle = begin();
    handle.append("one");
    handle.discard();
    handle.append("two");
    handle.keep();
    await settle();
    // After the delete reached the store: nothing would remove this part again.
    handle.append("three");
    await settle();
    await load(recordings);

    expect(unsentIds(recordings)).toEqual([]);
    expect(await store.list()).toEqual([]);
    expect(await store.readSegments(handle.id)).toEqual([]);
    expect(await locks.listHeld()).toEqual(new Set());
  });

  it("keeps the identity of the snapshot while nothing changed", async () => {
    const target = setup();
    await keepRecording(target, ["one"]);
    await load(target.recordings);
    const before = target.recordings.getSnapshot();
    await target.recordings.refresh();

    expect(target.recordings.getSnapshot()).toBe(before);
  });

  it("lists the newest first", async () => {
    const store = createMemoryDictationRecordingStore();
    await store.append(
      recordingMeta("old", { createdAt: NOW - 2, updatedAt: NOW, segmentCount: 1 }),
      segments(1),
    );
    await store.append(
      recordingMeta("new", { createdAt: NOW - 1, updatedAt: NOW, segmentCount: 1 }),
      segments(1),
    );
    const { recordings } = setup({ store });
    await load(recordings);

    expect(unsentIds(recordings)).toEqual(["new", "old"]);
  });
});

describe("loading", () => {
  it("finds the recording of a run that ended without warning", async () => {
    const store = createMemoryDictationRecordingStore();
    const handle = setup({ store }).begin();
    handle.append("one");
    handle.append("two");
    await settle();

    const { recordings } = setup({ store });
    await load(recordings);

    expect(unsentIds(recordings)).toEqual([handle.id]);
    expect((await recordings.read(handle.id)).map((segment) => segment.audio)).toEqual([
      "one",
      "two",
    ]);
  });

  it("tries again at the next subscribe after a failed load", async () => {
    const store = new FaultyStore();
    await store.inner.append(
      recordingMeta("one", { updatedAt: NOW, segmentCount: 1 }),
      segments(1),
    );
    store.failNextLists = 1;
    const { recordings } = setup({ store });
    await load(recordings);
    expect(unsentIds(recordings)).toEqual([]);

    recordings.subscribe(() => undefined);
    await vi.waitFor(() => expect(unsentIds(recordings)).toEqual(["one"]));
  });

  it("removes recordings after 14 days, except one that is in use", async () => {
    const store = createMemoryDictationRecordingStore();
    const locks = createMemoryDictationRecordingLocks();
    const ages: Record<string, number> = { expired: 15, young: 13, "expired-in-use": 15 };
    for (const [id, days] of Object.entries(ages)) {
      await store.append(
        recordingMeta(id, { updatedAt: NOW - days * DAY_MS, segmentCount: 1 }),
        segments(1),
      );
    }
    locks.hold("expired-in-use");
    const { recordings } = setup({ store, locks });
    await load(recordings);

    expect(unsentIds(recordings)).toEqual(["young"]);
    expect((await store.list()).map((meta) => meta.id).sort()).toEqual(["expired-in-use", "young"]);
    expect(await store.readSegments("expired")).toEqual([]);
  });
});

describe("a store that fails", () => {
  it("reports once and writes the failed part with the next one", async () => {
    const store = new FaultyStore();
    const { recordings, storageErrors, begin } = setup({ store });
    store.failNextAppends = 2;
    const handle = begin();
    expect(() => handle.append("one")).not.toThrow();
    await vi.waitFor(() => expect(store.appendCalls).toBe(1));
    handle.append("two");
    await vi.waitFor(() => expect(store.appendCalls).toBe(2));
    handle.append("three");
    await vi.waitFor(async () => expect(await store.readSegments(handle.id)).toHaveLength(3));

    expect(storageErrors).toEqual([new Error("The disk is full")]);
    expect((await recordings.read(handle.id)).map((segment) => segment.audio)).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("writes a failed last part when the recording is given up", async () => {
    const store = new FaultyStore();
    const { begin } = setup({ store });
    store.failNextAppends = 1;
    const handle = begin();
    handle.append("one");
    await vi.waitFor(() => expect(store.appendCalls).toBe(1));
    handle.keep();

    await vi.waitFor(async () => expect(await store.readSegments(handle.id)).toHaveLength(1));
  });

  it("still has every part, and can delete it, when no write works", async () => {
    const store = new FaultyStore();
    store.failNextAppends = Number.POSITIVE_INFINITY;
    const target = setup({ store });
    const id = await keepRecording(target, ["one", "two"]);

    expect(await target.recordings.read(id)).toEqual([
      { seq: 0, audio: "one" },
      { seq: 1, audio: "two" },
    ]);
    await target.recordings.remove(id);
    expect(unsentIds(target.recordings)).toEqual([]);
  });

  it("deletes a delivered recording at the next refresh when the first delete failed", async () => {
    const store = new FaultyStore();
    const target = setup({ store });
    const id = await keepRecording(target, ["one"]);
    store.failNextRemoves = 1;
    await target.recordings.transcribe({
      id,
      client: createHost().client,
      deliver: () => true,
    });
    expect(await store.list()).toHaveLength(1);

    await target.recordings.refresh();

    expect(await store.list()).toEqual([]);
    expect(unsentIds(target.recordings)).toEqual([]);
  });

  it("refuses to transcribe a recording with a hole, and keeps it", async () => {
    const store = createMemoryDictationRecordingStore();
    const [first, , third] = segments(3);
    await store.append(recordingMeta("one", { updatedAt: NOW, segmentCount: 3 }), [first, third]);
    const { recordings } = setup({ store });
    await load(recordings);
    const { client, daemon } = createHost();

    await expect(
      recordings.transcribe({ id: "one", client, deliver: () => true }),
    ).rejects.toBeInstanceOf(DictationRecordingIncompleteError);
    expect(daemon.started).toEqual([]);
    expect(unsentIds(recordings)).toEqual(["one"]);
  });
});

describe("transcribe", () => {
  async function setupUnsent() {
    const target = setup();
    const id = await keepRecording(target, ["one", "two"]);
    return { ...target, id, ...createHost() };
  }

  it("removes the recording once its text is delivered", async () => {
    const { recordings, store, id, client, daemon, sentAudio } = await setupUnsent();
    const delivered: string[] = [];
    await recordings.transcribe({
      id,
      client,
      deliver(text) {
        // Delivery comes first: a crash in between must leave the audio.
        expect(unsentIds(recordings)).toEqual([id]);
        delivered.push(text);
        return true;
      },
    });

    expect(delivered).toEqual(["the text"]);
    expect(sentAudio()).toEqual(["one", "two"]);
    expect(unsentIds(recordings)).toEqual([]);
    expect(await store.list()).toEqual([]);
    daemon.setConnected(false);
    daemon.setConnected(true);
    expect(daemon.started).toHaveLength(1);
  });

  it("keeps the recording when there is no text", async () => {
    const { recordings, id, client, answer } = await setupUnsent();
    answer(Promise.resolve("  "));
    const deliver = vi.fn(() => true);

    await expect(recordings.transcribe({ id, client, deliver })).rejects.toBeInstanceOf(
      DictationEmptyTranscriptError,
    );
    expect(deliver).not.toHaveBeenCalled();
    expect(recordings.getSnapshot().unsent).toEqual([
      expect.objectContaining({ id, transcribing: false }),
    ]);
  });

  it("keeps the recording when the host fails, and works the next time", async () => {
    const { recordings, id, client, answer } = await setupUnsent();
    answer(Promise.reject(new DictationStreamError("Speech worker crashed", { retryable: false })));
    await expect(recordings.transcribe({ id, client, deliver: () => true })).rejects.toThrow(
      "Speech worker crashed",
    );
    expect(unsentIds(recordings)).toEqual([id]);

    answer(Promise.resolve("the text"));
    await recordings.transcribe({ id, client, deliver: () => true });
    expect(unsentIds(recordings)).toEqual([]);
  });

  it("keeps the recording when the text had no place to go", async () => {
    const { recordings, id, client } = await setupUnsent();
    await recordings.transcribe({ id, client, deliver: () => false });

    expect(unsentIds(recordings)).toEqual([id]);
    expect(await recordings.read(id)).toHaveLength(2);
  });

  it("runs once for two calls at the same time", async () => {
    const { recordings, id, client, daemon, answer } = await setupUnsent();
    const finish: Deferred<string> = createDeferred();
    answer(finish.promise);
    const deliver = vi.fn(() => true);
    const first = recordings.transcribe({ id, client, deliver });
    const second = recordings.transcribe({ id, client, deliver });
    expect(recordings.getSnapshot().unsent[0]?.transcribing).toBe(true);
    await expect(recordings.remove(id)).rejects.toBeInstanceOf(DictationRecordingInUseError);
    finish.resolve("the text");
    await Promise.all([first, second]);

    expect(daemon.started).toHaveLength(1);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("ends at once when the connection drops, and keeps the recording", async () => {
    const { recordings, id, client, daemon, answer } = await setupUnsent();
    answer(new Promise(() => undefined));
    const run = recordings.transcribe({ id, client, deliver: () => true });
    const rejection = expect(run).rejects.toBeInstanceOf(DictationConnectionLostError);
    await daemon.waitFor(() => daemon.finishing.length === 1);
    daemon.setConnected(false);

    await rejection;
    expect(unsentIds(recordings)).toEqual([id]);
    daemon.setConnected(true);
    expect(daemon.started).toHaveLength(1);
  });
});

describe("two windows", () => {
  it("writes nothing before the lock is granted, so that a live recording never looks free", async () => {
    const store = new FaultyStore();
    const locks = createMemoryDictationRecordingLocks();
    const granted = createDeferred();
    const { begin } = setup({
      store,
      locks: {
        ...locks,
        hold: (id) => ({ ...locks.hold(id), granted: granted.promise }),
      },
    });
    begin().append("one");
    await settle();
    expect(store.appendCalls).toBe(0);

    granted.resolve();
    await vi.waitFor(async () => expect(await store.list()).toHaveLength(1));
  });

  it("cannot see what the other one records", async () => {
    const store = createMemoryDictationRecordingStore();
    const locks = createMemoryDictationRecordingLocks();
    const live = setup({ store, locks });
    const other = setup({ store, locks });
    const handle = live.begin();
    handle.append("one");
    await vi.waitFor(async () => expect(await store.list()).toHaveLength(1));
    await load(other.recordings);
    expect(unsentIds(other.recordings)).toEqual([]);

    handle.keep();
    await vi.waitFor(async () => expect(await locks.listHeld()).toEqual(new Set()));
    await other.recordings.refresh();
    expect(unsentIds(other.recordings)).toEqual([handle.id]);
  });

  it("refuses to touch a listed recording that the other one is using", async () => {
    const store = createMemoryDictationRecordingStore();
    const locks = createMemoryDictationRecordingLocks();
    const first = setup({ store, locks });
    const second = setup({ store, locks });
    const id = await keepRecording(first, ["one"]);
    await load(second.recordings);
    const { client, daemon, answer } = createHost();
    const finish: Deferred<string> = createDeferred();
    answer(finish.promise);
    const run = first.recordings.transcribe({ id, client, deliver: () => true });
    await daemon.waitFor(() => daemon.finishing.length === 1);

    await expect(second.recordings.remove(id)).rejects.toBeInstanceOf(DictationRecordingInUseError);
    await expect(
      second.recordings.transcribe({ id, client, deliver: () => true }),
    ).rejects.toBeInstanceOf(DictationRecordingInUseError);
    expect(await store.list()).toHaveLength(1);

    finish.resolve("the text");
    await run;
  });

  it("drops a recording that the other one removed", async () => {
    const store = createMemoryDictationRecordingStore();
    const locks = createMemoryDictationRecordingLocks();
    const first = setup({ store, locks });
    const second = setup({ store, locks });
    const id = await keepRecording(first, ["one"]);
    await load(first.recordings);
    await load(second.recordings);

    await second.recordings.remove(id);
    expect(unsentIds(first.recordings)).toEqual([id]);
    await first.recordings.refresh();
    expect(unsentIds(first.recordings)).toEqual([]);
  });
});
