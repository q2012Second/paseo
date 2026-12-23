import { IDBKeyRange as FakeIDBKeyRange, indexedDB as fakeIndexedDb } from "fake-indexeddb";
import { expect, it } from "vitest";
import { recordingMeta, runDictationRecordingStoreContract, segments } from "./store.contract";
import { createIndexedDbDictationRecordingStore } from "./store.web";

globalThis.indexedDB = fakeIndexedDb;
globalThis.IDBKeyRange = FakeIDBKeyRange;

let databaseSequence = 0;

function nextDatabaseName(): string {
  databaseSequence += 1;
  return `dictation-recordings-test-${databaseSequence}`;
}

runDictationRecordingStoreContract("IndexedDB", () =>
  createIndexedDbDictationRecordingStore(nextDatabaseName()),
);

it("finds a recording with all its segments after the app was killed", async () => {
  const databaseName = nextDatabaseName();
  const meta = recordingMeta("one", { segmentCount: 11 });
  await createIndexedDbDictationRecordingStore(databaseName).append(meta, segments(11));

  const reopened = createIndexedDbDictationRecordingStore(databaseName);

  expect(await reopened.list()).toEqual([meta]);
  expect(await reopened.readSegments("one")).toEqual(segments(11));
});

it("opens the database again after another window asked it to close", async () => {
  const databaseName = nextDatabaseName();
  const store = createIndexedDbDictationRecordingStore(databaseName);
  await store.append(recordingMeta("one", { segmentCount: 1 }), segments(1));
  await new Promise<void>((resolve, reject) => {
    const request = fakeIndexedDb.deleteDatabase(databaseName);
    request.addEventListener("success", () => resolve());
    request.addEventListener("error", () => reject(request.error));
  });

  const meta = recordingMeta("two", { segmentCount: 1 });
  await store.append(meta, segments(1));

  expect(await store.list()).toEqual([meta]);
});
