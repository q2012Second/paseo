import {
  createDaemonDictationTransportClient,
  type DaemonDictationClientSource,
} from "@/dictation/daemon-transport-client";
import type { AudioBufferReader } from "@/dictation/local-audio-recording";
import { DictationTranscriptionTransport } from "@/dictation/transcription-transport";
import { generateMessageId } from "@/types/stream";
import type {
  DictationRecordingLocks,
  DictationRecordingMeta,
  DictationRecordingScope,
  DictationRecordingStore,
  DictationSegment,
} from "./types";

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
// 16 kHz, 16 bit, mono: the only format that dictation captures.
const PCM_BYTES_PER_MS = 32;

export interface UnsentRecording extends DictationRecordingMeta {
  transcribing: boolean;
}

export interface DictationRecordingsSnapshot {
  /** Recordings that no dictation owns, newest first. */
  unsent: readonly UnsentRecording[];
}

export interface BeginDictationRecordingInput {
  scope: DictationRecordingScope;
  format: string;
  /** Called once, at the first segment that did not reach the store. */
  onStorageError: (error: unknown) => void;
}

export interface DictationRecordingHandle {
  readonly id: string;
  /** Never throws. */
  append(audio: string): void;
  /** Gives up ownership: the recording becomes unsent, or goes away when it has no audio. */
  keep(): void;
  discard(): void;
}

export interface TranscribeRecordingInput {
  id: string;
  client: DaemonDictationClientSource;
  /** Returns false when the text had no place to go. The recording then stays. */
  deliver: (text: string) => boolean;
}

export class DictationRecordingInUseError extends Error {
  constructor(readonly recordingId: string) {
    super("This recording is in use.");
    this.name = "DictationRecordingInUseError";
  }
}

export class DictationRecordingIncompleteError extends Error {
  constructor(readonly recordingId: string) {
    super("A part of this recording is missing.");
    this.name = "DictationRecordingIncompleteError";
  }
}

export class DictationConnectionLostError extends Error {
  constructor() {
    super("The connection to the host was lost.");
    this.name = "DictationConnectionLostError";
  }
}

export class DictationEmptyTranscriptError extends Error {
  constructor(readonly recordingId: string) {
    super("No transcription was returned.");
    this.name = "DictationEmptyTranscriptError";
  }
}

interface RecordingEntry {
  meta: DictationRecordingMeta;
  owned: boolean;
  transcribing: boolean;
  /** The store has had this recording, so its absence there means that another window removed it. */
  stored: boolean;
  /** Segments that are not known to be in the store, a failed write included. */
  unwritten: DictationSegment[];
  /** Settles when the writes so far are done. Never rejects. */
  queue: Promise<void>;
}

function base64ByteLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : Number(base64.endsWith("="));
  return Math.floor((base64.length * 3) / 4) - padding;
}

function isWithoutGap(segments: readonly DictationSegment[], count: number): boolean {
  return segments.length === count && segments.every((segment, index) => segment.seq === index);
}

function createSealedReader(
  format: string,
  segments: readonly DictationSegment[],
): AudioBufferReader {
  return {
    format,
    getChunkCount: () => segments.length,
    getChunkBase64: (seq) => segments[seq]?.audio ?? null,
    isSealed: () => true,
    subscribe: () => () => undefined,
  };
}

/** Resolves with an empty text when the host heard nothing. */
async function transcribeSegments(input: {
  client: DaemonDictationClientSource;
  format: string;
  segments: readonly DictationSegment[];
}): Promise<string> {
  const transport = new DictationTranscriptionTransport({
    client: createDaemonDictationTransportClient(input.client),
    createDictationId: generateMessageId,
  });
  try {
    return await new Promise<string>((resolve, reject) => {
      transport.subscribe((state) => {
        if (state.kind === "completed") resolve(state.text);
        if (state.kind === "empty") resolve("");
        if (state.kind === "failed") reject(new Error(state.reason ?? ""));
        // The user starts this one by hand, so it does not wait for the host to come back.
        if (state.kind === "waiting_for_connection") reject(new DictationConnectionLostError());
      });
      transport.attach(createSealedReader(input.format, input.segments));
    });
  } finally {
    transport.dispose();
  }
}

/**
 * Holds every dictation from its first second of audio until its text is delivered. A recording is
 * owned by the dictation that captures it, or it is unsent and waits for the user.
 */
export class DictationRecordings {
  private readonly entries = new Map<string, RecordingEntry>();
  private readonly removedIds = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private snapshot: DictationRecordingsSnapshot | null = null;
  private loaded = false;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly store: DictationRecordingStore,
    private readonly locks: DictationRecordingLocks,
    private readonly env: { now: () => number; createId: () => string },
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.loaded) void this.refresh();
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DictationRecordingsSnapshot => {
    this.snapshot ??= this.buildSnapshot();
    return this.snapshot;
  };

  /** Reads what other windows and earlier runs left in the store. Never rejects. */
  refresh(): Promise<void> {
    this.loading ??= this.loadSafely();
    return this.loading;
  }

  begin(input: BeginDictationRecordingInput): DictationRecordingHandle {
    const id = this.env.createId();
    const createdAt = this.env.now();
    const hold = this.locks.hold(id);
    const entry: RecordingEntry = {
      meta: {
        id,
        serverId: input.scope.serverId,
        scopeId: input.scope.scopeId,
        format: input.format,
        createdAt,
        updatedAt: createdAt,
        segmentCount: 0,
        durationMs: 0,
      },
      owned: true,
      transcribing: false,
      stored: false,
      unwritten: [],
      // The first write waits for the lock, so that no window can list a live recording as free.
      queue: hold.granted,
    };
    this.entries.set(id, entry);

    let reportStorageError: BeginDictationRecordingInput["onStorageError"] | null =
      input.onStorageError;
    const write = async () => {
      try {
        await this.writeUnwritten(entry);
      } catch (error) {
        const report = reportStorageError;
        reportStorageError = null;
        report?.(error);
      }
    };

    const discard = () => {
      if (this.removedIds.has(id)) return;
      this.forget(id);
      if (entry.meta.segmentCount > 0) this.enqueue(entry, () => this.store.remove(id));
      this.enqueue(entry, () => hold.release());
    };

    return {
      id,
      append: (audio) => {
        if (this.removedIds.has(id)) return;
        this.addSegment(entry, audio);
        this.enqueue(entry, write);
      },
      keep: () => {
        if (!entry.owned || this.removedIds.has(id)) return;
        if (entry.meta.segmentCount === 0) {
          discard();
          return;
        }
        entry.owned = false;
        this.enqueue(entry, write);
        this.enqueue(entry, () => hold.release());
        this.emit();
      },
      discard,
    };
  }

  /** The audio in order, with the parts that never reached the store. */
  async read(id: string): Promise<DictationSegment[]> {
    // Taken before the store is read: a write that ends in between would hide its segments.
    const inMemory = this.entries.get(id)?.unwritten.slice() ?? [];
    const audioBySeq = new Map<number, string>();
    for (const { seq, audio } of await this.readStored(id, inMemory.length)) {
      audioBySeq.set(seq, audio);
    }
    for (const { seq, audio } of inMemory) audioBySeq.set(seq, audio);
    return Array.from(audioBySeq, ([seq, audio]) => ({ seq, audio })).sort(
      (left, right) => left.seq - right.seq,
    );
  }

  async remove(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.transcribing) throw new DictationRecordingInUseError(id);
    await this.runExclusive(entry, async () => {
      // A recording that a broken store never took must still go away when the user deletes it.
      if (entry.stored) await this.store.remove(id);
      this.forget(id);
    });
  }

  async transcribe({ id, client, deliver }: TranscribeRecordingInput): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry || entry.transcribing) return;
    entry.transcribing = true;
    this.emit();
    try {
      await this.runExclusive(entry, async () => {
        const segments = await this.read(id);
        if (!isWithoutGap(segments, entry.meta.segmentCount)) {
          throw new DictationRecordingIncompleteError(id);
        }
        const text = await transcribeSegments({ client, format: entry.meta.format, segments });
        if (!text) throw new DictationEmptyTranscriptError(id);
        if (!deliver(text)) return;
        this.forget(id);
        await this.store.remove(id).catch((error: unknown) => {
          // The text is delivered, so this is not a failed transcription.
          console.error("[DictationRecordings] Failed to delete a transcribed recording", error);
        });
      });
    } finally {
      entry.transcribing = false;
      this.emit();
    }
  }

  private addSegment(entry: RecordingEntry, audio: string): void {
    const { meta } = entry;
    entry.unwritten.push({ seq: meta.segmentCount, audio });
    entry.meta = {
      ...meta,
      updatedAt: this.env.now(),
      segmentCount: meta.segmentCount + 1,
      durationMs: meta.durationMs + Math.round(base64ByteLength(audio) / PCM_BYTES_PER_MS),
    };
  }

  private async writeUnwritten(entry: RecordingEntry): Promise<void> {
    const segments = entry.unwritten.slice();
    if (segments.length === 0 || this.removedIds.has(entry.meta.id)) return;
    await this.store.append(entry.meta, segments);
    entry.stored = true;
    entry.unwritten = entry.unwritten.slice(segments.length);
  }

  private enqueue(entry: RecordingEntry, job: () => Promise<void>): void {
    const previous = entry.queue;
    entry.queue = (async () => {
      await previous;
      try {
        await job();
      } catch (error) {
        console.error("[DictationRecordings] A queued step of a recording failed", error);
      }
    })();
  }

  private async readStored(id: string, inMemoryCount: number): Promise<DictationSegment[]> {
    try {
      return await this.store.readSegments(id);
    } catch (error) {
      if (inMemoryCount === 0) throw error;
      return [];
    }
  }

  private async runExclusive(entry: RecordingEntry, task: () => Promise<void>): Promise<void> {
    const { id } = entry.meta;
    if (entry.owned) throw new DictationRecordingInUseError(id);
    // A recording that was kept a moment ago holds its lock until its last write is done.
    await entry.queue;
    const run = await this.locks.runIfFree(id, task);
    if (!run.ran) throw new DictationRecordingInUseError(id);
  }

  private forget(id: string): void {
    this.removedIds.add(id);
    this.entries.delete(id);
    this.emit();
  }

  private async loadSafely(): Promise<void> {
    try {
      await this.load();
      this.loaded = true;
    } catch (error) {
      console.error("[DictationRecordings] Failed to load recordings", error);
    } finally {
      this.loading = null;
    }
  }

  private async load(): Promise<void> {
    const storedBefore = Array.from(this.entries.values()).filter((entry) => entry.stored);
    const listed = await this.store.list();
    // Read after the list: a listed recording was locked before its first write, so one that is
    // free now is not live.
    const heldIds = await this.locks.listHeld();
    const listedIds = new Set(listed.map((meta) => meta.id));

    let changed = false;
    for (const entry of storedBefore) {
      if (entry.owned || listedIds.has(entry.meta.id)) continue;
      changed = this.entries.delete(entry.meta.id) || changed;
    }

    const obsoleteIds: string[] = [];
    for (const meta of listed) {
      if (heldIds.has(meta.id)) continue;
      // A removed one is still listed when its delete failed. The next run would offer it again.
      if (this.removedIds.has(meta.id) || meta.updatedAt < this.env.now() - RETENTION_MS) {
        obsoleteIds.push(meta.id);
        continue;
      }
      // The last part of the audio can reach the store after another window listed the recording.
      const knownCount = this.entries.get(meta.id)?.meta.segmentCount ?? -1;
      if (meta.segmentCount > knownCount) {
        this.entries.set(meta.id, this.createLoadedEntry(meta));
        changed = true;
      }
    }
    if (changed) this.emit();
    for (const id of obsoleteIds) await this.removeObsolete(id);
  }

  private createLoadedEntry(meta: DictationRecordingMeta): RecordingEntry {
    return {
      meta,
      owned: false,
      transcribing: false,
      stored: true,
      unwritten: [],
      queue: Promise.resolve(),
    };
  }

  private async removeObsolete(id: string): Promise<void> {
    const run = await this.locks.runIfFree(id, () => this.store.remove(id));
    if (run.ran) this.forget(id);
  }

  private buildSnapshot(): DictationRecordingsSnapshot {
    const unsent: UnsentRecording[] = [];
    for (const { meta, owned, transcribing } of this.entries.values()) {
      if (!owned) unsent.push({ ...meta, transcribing });
    }
    unsent.sort((left, right) => right.createdAt - left.createdAt);
    return { unsent };
  }

  private emit(): void {
    this.snapshot = null;
    for (const listener of this.listeners) listener();
  }
}
