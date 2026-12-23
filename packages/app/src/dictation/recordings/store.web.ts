import type { DictationRecordingMeta, DictationRecordingStore, DictationSegment } from "./types";

const DATABASE_NAME = "paseo-dictation-recordings";
const DATABASE_VERSION = 1;
const RECORDINGS_STORE = "recordings";
const SEGMENTS_STORE = "segments";
const ALL_STORES = [RECORDINGS_STORE, SEGMENTS_STORE];

interface StoredSegment extends DictationSegment {
  recordingId: string;
}

function requestResult<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("Dictation recording request failed")),
    );
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("Dictation recording transaction was aborted")),
    );
  });
}

function segmentRange(recordingId: string): IDBKeyRange {
  return IDBKeyRange.bound([recordingId], [recordingId, []]);
}

function openDatabase(databaseName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, DATABASE_VERSION);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(RECORDINGS_STORE, { keyPath: "id" });
      request.result.createObjectStore(SEGMENTS_STORE, { keyPath: ["recordingId", "seq"] });
    });
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("Failed to open dictation recordings")),
    );
  });
}

/** @package Test seam for an isolated database. */
export function createIndexedDbDictationRecordingStore(
  databaseName: string,
): DictationRecordingStore {
  let connection: Promise<IDBDatabase> | null = null;

  function connect(): Promise<IDBDatabase> {
    if (connection) return connection;
    const opening = openDatabase(databaseName).then((database) => {
      function forget() {
        if (connection === opening) connection = null;
      }
      database.addEventListener("close", forget);
      database.addEventListener("versionchange", () => {
        database.close();
        forget();
      });
      return database;
    });
    connection = opening;
    opening.catch(() => {
      if (connection === opening) connection = null;
    });
    return opening;
  }

  async function write(operation: (transaction: IDBTransaction) => void): Promise<void> {
    const database = await connect();
    // "strict" reaches the disk before `complete`, so a recording survives a power cut.
    const transaction = database.transaction(ALL_STORES, "readwrite", { durability: "strict" });
    const completion = transactionComplete(transaction);
    try {
      operation(transaction);
    } catch (error) {
      transaction.abort();
      await completion.catch(() => undefined);
      throw error;
    }
    await completion;
  }

  async function list(): Promise<DictationRecordingMeta[]> {
    const database = await connect();
    const transaction = database.transaction(RECORDINGS_STORE, "readonly");
    return requestResult<DictationRecordingMeta[]>(
      transaction.objectStore(RECORDINGS_STORE).getAll(),
    );
  }

  function append(
    meta: DictationRecordingMeta,
    segments: readonly DictationSegment[],
  ): Promise<void> {
    return write((transaction) => {
      transaction.objectStore(RECORDINGS_STORE).put(meta);
      const segmentStore = transaction.objectStore(SEGMENTS_STORE);
      for (const segment of segments) {
        const stored: StoredSegment = {
          recordingId: meta.id,
          seq: segment.seq,
          audio: segment.audio,
        };
        segmentStore.put(stored);
      }
    });
  }

  async function readSegments(id: string): Promise<DictationSegment[]> {
    const database = await connect();
    const transaction = database.transaction(SEGMENTS_STORE, "readonly");
    const stored = await requestResult<StoredSegment[]>(
      transaction.objectStore(SEGMENTS_STORE).getAll(segmentRange(id)),
    );
    return stored.map(({ seq, audio }) => ({ seq, audio }));
  }

  function remove(id: string): Promise<void> {
    return write((transaction) => {
      transaction.objectStore(RECORDINGS_STORE).delete(id);
      transaction.objectStore(SEGMENTS_STORE).delete(segmentRange(id));
    });
  }

  return { list, append, readSegments, remove };
}

export function createDictationRecordingStore(): DictationRecordingStore {
  return createIndexedDbDictationRecordingStore(DATABASE_NAME);
}
