import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { UploadedFileAttachment } from "@getpaseo/protocol/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAgentMessageDelivery,
  createMemoryAgentMessageQueueStore,
} from "../agent/agent-messages/index.js";
import { AgentStorage, agentStorageSchema } from "../agent/agent-storage.js";
import { openDaemonDatabase, type DaemonDatabase } from "../database/index.js";
import { createTempDirSync, removeTempDirSync } from "../../test-utils/temp-dir.js";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { writeUploadedImage } from "./index.js";
import { createUploadOwners, uploadOwnersSchema, type UploadOwners } from "./upload-owners.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// Uploads get their time from the file system, so the daemon clock starts just before it.
const START = Date.now() - 60_000;
const canDenyRemove = process.platform !== "win32" && process.getuid?.() !== 0;

interface OwnerRow {
  upload_id: string;
  agent_id: string;
  needed_at: number;
  released_at: number | null;
}

let home: string;
let database: DaemonDatabase;
let storage: AgentStorage;
let owners: UploadOwners;
let now: number;
let live: Set<string>;
let warnings: unknown[];
let ticks: Array<{ tick: () => void; intervalMs: number }>;
let cancelled: number;

beforeEach(() => {
  home = createTempDirSync("paseo-upload-owners-", { cleanup: "manual" });
  database = openDatabase();
  now = START;
  live = new Set();
  warnings = [];
  ticks = [];
  cancelled = 0;
  storage = openStorage();
  owners = openOwners();
});

afterEach(async () => {
  await owners.close();
  database.close();
  removeTempDirSync(home);
});

function openDatabase(): DaemonDatabase {
  return openDaemonDatabase({
    path: join(home, "paseo.db"),
    modules: [agentStorageSchema, uploadOwnersSchema],
    logger: createTestLogger(),
  });
}

function openStorage(): AgentStorage {
  return new AgentStorage(join(home, "agents"), createTestLogger(), { database });
}

function openOwners(): UploadOwners {
  return createUploadOwners({
    database,
    paseoHome: home,
    agentStorage: storage,
    isInUse: (agentId) => live.has(agentId),
    logger: { warn: (...args: unknown[]) => void warnings.push(args) },
    now: () => now,
    schedule: (tick, intervalMs) => {
      ticks.push({ tick, intervalMs });
      return () => {
        cancelled += 1;
      };
    },
  });
}

function saveUpload(): Promise<UploadedFileAttachment> {
  return writeUploadedImage({
    paseoHome: home,
    data: Buffer.from("file bytes").toString("base64"),
    mimeType: "image/png",
  });
}

async function saveChat(id: string, archivedAt: number | null = null): Promise<void> {
  const at = new Date(START).toISOString();
  await storage.upsert({
    id,
    provider: "claude",
    cwd: "/tmp/project",
    createdAt: at,
    updatedAt: at,
    labels: {},
    metadata: {},
    lastStatus: "closed",
    archivedAt: archivedAt === null ? null : new Date(archivedAt).toISOString(),
  });
}

function folderOf(upload: { id: string }): string {
  return join(home, "uploads", upload.id);
}

function storeBeforeThisRun(upload: { id: string }): void {
  const before = new Date(START - DAY_MS);
  utimesSync(folderOf(upload), before, before);
}

function ownerRows(): OwnerRow[] {
  return database.read((sql) =>
    sql.all<OwnerRow>(
      "SELECT upload_id, agent_id, needed_at, released_at FROM upload_owners ORDER BY upload_id, agent_id",
    ),
  );
}

function insertOwner(uploadId: string, agentId: string): void {
  database.write((sql) =>
    sql.run(
      "INSERT INTO upload_owners (upload_id, agent_id, needed_at, owners_known_since) VALUES (?, ?, ?, ?)",
      uploadId,
      agentId,
      now,
      START,
    ),
  );
}

/** Every query on the table then fails, without the wait of a locked database. */
function breakOwnerTable(): void {
  database.write((sql) => sql.exec("ALTER TABLE upload_owners RENAME TO upload_owners_moved"));
}

function repairOwnerTable(): void {
  database.write((sql) => sql.exec("ALTER TABLE upload_owners_moved RENAME TO upload_owners"));
}

describe("sweep", () => {
  it("removes the upload of a chat archived for 366 days", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat", START);

    now = START + 366 * DAY_MS;
    await owners.sweep();

    expect(existsSync(folderOf(upload))).toBe(false);
    expect(ownerRows()).toEqual([]);
  });

  it("keeps the upload of a chat archived for 364 days", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat", START);

    now = START + 364 * DAY_MS;
    await owners.sweep();

    expect(existsSync(upload.path)).toBe(true);
    expect(ownerRows()).toHaveLength(1);
  });

  it("keeps the upload of a restored chat and counts 365 days again from the next archive", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat", START);
    await saveChat("chat", null);

    now = START + 500 * DAY_MS;
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    await saveChat("chat", now);
    now += 364 * DAY_MS;
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    now += 2 * DAY_MS;
    await owners.sweep();
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it("keeps an upload just sent to a chat that is still marked as archived", async () => {
    const upload = await saveUpload();
    await saveChat("chat", START);

    now = START + 500 * DAY_MS;
    owners.claim({ agentId: "chat", uploads: [upload] });
    await owners.sweep();

    expect(existsSync(upload.path)).toBe(true);
  });

  it("counts 365 days from the last sweep that saw the chat live, also when its archive date is older", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat");
    now = START + 400 * DAY_MS;
    await owners.sweep();

    // The archive of a parent can give its own old date to a chat.
    await saveChat("chat", START);
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    now += 366 * DAY_MS;
    await owners.sweep();
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it("keeps the upload of a chat whose restore has started", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat", START);

    now = START + 400 * DAY_MS;
    owners.keep("chat");
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    now += 366 * DAY_MS;
    await owners.sweep();
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it.each(["restore", "message"])(
    "keeps the next upload when a %s needs it while the first remove runs",
    async (event) => {
      const [first, second] = [await saveUpload(), await saveUpload()];
      owners.claim({ agentId: "first", uploads: [first] });
      owners.claim({ agentId: "second", uploads: [second] });
      await saveChat("first", START);
      await saveChat("second", START);
      now = START + 400 * DAY_MS;

      const getMany = vi.spyOn(storage, "getMany");
      const swept = owners.sweep();
      // The sweep waits for the same promise and comes first, so its first remove runs after this.
      await getMany.mock.results[0]?.value;
      expect(() => owners.claim({ agentId: "third", uploads: [first] })).toThrow(
        "Uploaded file not found",
      );
      if (event === "restore") owners.keep("second");
      else owners.claim({ agentId: "third", uploads: [second] });
      await swept;

      expect(existsSync(folderOf(first))).toBe(false);
      expect(existsSync(second.path)).toBe(true);
    },
  );

  it("keeps an upload in two chats until both let go of it", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    owners.claim({ agentId: "second", uploads: [upload] });
    await saveChat("first", START);
    await saveChat("second");

    now = START + 366 * DAY_MS;
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);
    expect(ownerRows()).toHaveLength(2);

    await owners.releaseChat("second");
    expect(existsSync(upload.path)).toBe(true);

    await owners.sweep();
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it("keeps the upload of an unknown chat, also after many days", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "unknown", uploads: [upload] });

    now = START + 500 * DAY_MS;
    await owners.sweep();

    expect(existsSync(upload.path)).toBe(true);
    expect(ownerRows()).toHaveLength(1);
  });

  it("keeps the upload of a chat that was never created, also in a later daemon run", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "never-created", uploads: [upload] });
    await saveChat("other");

    // No close: the daemon was killed.
    owners = openOwners();
    now = START + 500 * DAY_MS;
    await owners.sweep();

    expect(existsSync(upload.path)).toBe(true);
  });

  it("keeps the upload of a chat archived long ago while the chat is in use", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    await saveChat("chat", START);
    live.add("chat");

    now = START + 500 * DAY_MS;
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    live.delete("chat");
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);

    now += 366 * DAY_MS;
    await owners.sweep();
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it("keeps the upload of a chat whose saved record cannot be read", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "damaged", uploads: [upload] });
    await saveChat("damaged", START);
    database.write((sql) => sql.run("UPDATE agents SET record_json = '{}' WHERE id = 'damaged'"));

    now = START + 500 * DAY_MS;
    await owners.sweep();

    expect(existsSync(upload.path)).toBe(true);
  });

  it("keeps an upload that no message ever carried", async () => {
    const unsent = await saveUpload();
    const sent = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [sent] });
    await owners.releaseChat("chat");

    now = START + 500 * DAY_MS;
    await owners.sweep();

    expect(existsSync(folderOf(sent))).toBe(false);
    expect(existsSync(unsent.path)).toBe(true);
  });

  it("keeps an upload from an earlier daemon run that has no owner, also after it is sent again", async () => {
    const upload = await saveUpload();
    storeBeforeThisRun(upload);

    owners.claim({ agentId: "second", uploads: [upload] });
    await owners.releaseChat("second");
    expect(existsSync(upload.path)).toBe(true);

    owners.claim({ agentId: "third", uploads: [upload] });
    await owners.releaseChat("third");
    expect(existsSync(upload.path)).toBe(true);
  });

  it("removes an upload that got its second owner after a daemon restart", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    await owners.close();
    now = Date.now() + DAY_MS;
    owners = openOwners();

    owners.claim({ agentId: "second", uploads: [upload] });
    await owners.releaseChat("first");
    expect(existsSync(upload.path)).toBe(true);

    await owners.releaseChat("second");
    expect(existsSync(folderOf(upload))).toBe(false);
  });

  it.runIf(canDenyRemove).each(["sweep", "daemon run"])(
    "logs a failed remove, goes on, and tries again at the next %s",
    async (next) => {
      const [stuck, other] = [await saveUpload(), await saveUpload()];
      owners.claim({ agentId: "chat", uploads: [stuck, other] });
      chmodSync(folderOf(stuck), 0o500);
      try {
        await owners.releaseChat("chat");
      } finally {
        chmodSync(folderOf(stuck), 0o700);
      }

      expect(warnings).toHaveLength(1);
      expect(existsSync(stuck.path)).toBe(true);
      expect(existsSync(folderOf(other))).toBe(false);
      expect(ownerRows().map((row) => row.upload_id)).toEqual([stuck.id]);

      if (next === "daemon run") owners = openOwners();
      await owners.sweep();
      expect(existsSync(folderOf(stuck))).toBe(false);
      expect(ownerRows()).toEqual([]);
    },
  );

  it("runs once after start and then once a day until closed", async () => {
    const first = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [first] });
    await saveChat("chat", START);
    now = START + 366 * DAY_MS;

    owners.start();
    await owners.sweep();
    expect(existsSync(folderOf(first))).toBe(false);
    expect(ticks.map(({ intervalMs }) => intervalMs)).toEqual([DAY_MS]);

    const second = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [second] });
    now += 366 * DAY_MS;
    ticks[0]?.tick();
    await owners.sweep();
    expect(existsSync(folderOf(second))).toBe(false);

    await owners.close();
    expect(cancelled).toBe(1);
  });

  it("finishes one remove at close and leaves the rest to the next daemon run", async () => {
    const uploads = [await saveUpload(), await saveUpload(), await saveUpload()];
    owners.claim({ agentId: "chat", uploads });

    const released = owners.releaseChat("chat");
    await owners.close();
    await released;

    const left = uploads.filter((upload) => existsSync(upload.path)).map(({ id }) => id);
    expect(left).toHaveLength(2);
    expect(ownerRows().map((row) => row.upload_id)).toEqual(left.sort());

    owners = openOwners();
    await owners.sweep();
    expect(uploads.filter((upload) => existsSync(folderOf(upload)))).toEqual([]);
    expect(ownerRows()).toEqual([]);
  });

  it("does not wait for the database once per upload at close", async () => {
    const uploads = [await saveUpload(), await saveUpload(), await saveUpload()];
    owners.claim({ agentId: "chat", uploads });
    const released = owners.releaseChat("chat");
    breakOwnerTable();
    const write = vi.spyOn(database, "write");

    await owners.close();
    await released;

    expect(write).toHaveBeenCalledTimes(1);
    write.mockRestore();
    repairOwnerTable();
    owners = openOwners();
    await owners.sweep();
    expect(uploads.filter((upload) => existsSync(folderOf(upload)))).toEqual([]);
    expect(ownerRows()).toEqual([]);
  });
});

describe("database faults", () => {
  it("keeps an upload whose claim could not be saved, and saves the claim at the next sweep", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    await saveChat("second");
    breakOwnerTable();
    owners.claim({ agentId: "second", uploads: [upload] });
    expect(warnings).toHaveLength(1);
    repairOwnerTable();

    await owners.releaseChat("first");
    expect(existsSync(upload.path)).toBe(true);

    now = START + 2 * DAY_MS;
    await owners.sweep();
    expect(existsSync(upload.path)).toBe(true);
    expect(ownerRows().map((row) => row.agent_id)).toContain("second");
  });

  it.each(["works again", "still fails"])(
    "keeps the upload of an unsaved claim when the first chat is deleted, the database %s and the daemon is killed",
    async (state) => {
      const upload = await saveUpload();
      owners.claim({ agentId: "first", uploads: [upload] });
      await saveChat("second");
      breakOwnerTable();
      owners.claim({ agentId: "second", uploads: [upload] });
      if (state === "works again") repairOwnerTable();
      await owners.releaseChat("first");
      if (state === "still fails") repairOwnerTable();

      // No close: the daemon was killed.
      owners = openOwners();
      now = START + 500 * DAY_MS;
      await owners.sweep();

      expect(existsSync(upload.path)).toBe(true);
    },
  );

  it("saves the claim at close, so the next daemon run knows the chat", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    breakOwnerTable();
    owners.claim({ agentId: "second", uploads: [upload] });
    repairOwnerTable();
    await owners.close();

    owners = openOwners();
    await owners.releaseChat("first");

    expect(existsSync(upload.path)).toBe(true);
    await owners.releaseChat("second");
    expect(existsSync(folderOf(upload))).toBe(false);
  });
});

describe("what a remove can touch", () => {
  it.skipIf(process.platform === "win32")(
    "leaves a link in place of the folder and its target alone",
    async () => {
      const upload = await saveUpload();
      owners.claim({ agentId: "chat", uploads: [upload] });
      const outside = join(home, "outside");
      renameSync(folderOf(upload), outside);
      symlinkSync(outside, folderOf(upload));

      await owners.releaseChat("chat");

      expect(readFileSync(join(outside, upload.fileName), "utf8")).toBe("file bytes");
      expect(existsSync(folderOf(upload))).toBe(true);
    },
  );

  it.skipIf(process.platform === "win32")(
    "removes a link inside the folder but not its target",
    async () => {
      const upload = await saveUpload();
      owners.claim({ agentId: "chat", uploads: [upload] });
      const outside = join(home, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "keep.txt"), "keep");
      symlinkSync(outside, join(folderOf(upload), "linked"));

      await owners.releaseChat("chat");

      expect(existsSync(folderOf(upload))).toBe(false);
      expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep");
    },
  );

  it("leaves a plain file in place of the folder alone", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    removeTempDirSync(folderOf(upload));
    writeFileSync(folderOf(upload), "plain file");

    await owners.releaseChat("chat");

    expect(readFileSync(folderOf(upload), "utf8")).toBe("plain file");
  });

  it("ignores ids that the upload writer does not make", async () => {
    const upload = await saveUpload();
    const outside = join(home, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "keep");
    const ids = [
      "../outside",
      "..",
      ".",
      "",
      `${upload.id}/../../outside`,
      `${upload.id}/${upload.fileName}`,
      `${upload.id}\\..\\..\\outside`,
      `${upload.id}\n`,
      upload.id.toUpperCase(),
      "upload_1",
    ];

    owners.claim({ agentId: "chat", uploads: ids.map((id) => ({ ...upload, id })) });
    expect(ownerRows()).toEqual([]);

    for (const id of ids) insertOwner(id, "chat");
    await owners.releaseChat("chat");

    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep");
    expect(existsSync(upload.path)).toBe(true);
  });

  it("uses the upload id and never the path that a client sent", async () => {
    const upload = await saveUpload();
    const other = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [{ ...upload, path: other.path }] });

    await owners.releaseChat("chat");

    expect(existsSync(folderOf(upload))).toBe(false);
    expect(existsSync(other.path)).toBe(true);
  });
});

describe("messages and removes at the same time", () => {
  it("refuses a message whose upload is being removed or is gone", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });

    const released = owners.releaseChat("first");
    expect(() => owners.claim({ agentId: "second", uploads: [upload] })).toThrow(
      `Uploaded file not found: ${upload.fileName}`,
    );
    await released;

    expect(() => owners.claim({ agentId: "second", uploads: [upload] })).toThrow(
      `Uploaded file not found: ${upload.fileName}`,
    );
    expect(ownerRows()).toEqual([]);
  });

  it("keeps an upload that a second chat took before the first one was deleted", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    owners.claim({ agentId: "second", uploads: [upload] });

    await owners.releaseChat("first");

    expect(existsSync(upload.path)).toBe(true);
    expect(ownerRows()).toMatchObject([
      { agent_id: "first", released_at: START },
      { agent_id: "second", released_at: null },
    ]);
  });

  it("needs an upload again when a released chat gets it in a new message", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    owners.claim({ agentId: "second", uploads: [upload] });
    await owners.releaseChat("first");
    owners.claim({ agentId: "first", uploads: [upload] });

    await owners.releaseChat("second");

    expect(existsSync(upload.path)).toBe(true);
  });

  it("does not reject a chat delete when the owner table cannot be read", async () => {
    database.close();
    await expect(owners.releaseChat("chat")).resolves.toBeUndefined();
    await expect(owners.sweep()).resolves.toBeUndefined();
    expect(warnings).toHaveLength(2);
  });
});

describe("message delivery", () => {
  function createDelivery() {
    return createAgentMessageDelivery({
      store: createMemoryAgentMessageQueueStore(),
      paseoHome: home,
      claimUploads: (input) => owners.claim(input),
      isRunning: () => true,
      dispatch: async () => "turn_started",
      onError: (error) => {
        throw error;
      },
    });
  }

  it("a queued message holds its upload after the first chat is deleted", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    const delivery = createDelivery();
    await delivery.enqueue({ recipientId: "second", text: "Look", attachments: [upload] });

    await owners.releaseChat("first");

    expect(existsSync(upload.path)).toBe(true);
    await delivery.close();
  });

  it("a queued message with a removed upload is refused and not saved", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    await owners.releaseChat("first");
    const delivery = createDelivery();

    await expect(
      delivery.enqueue({ recipientId: "second", text: "Look", attachments: [upload] }),
    ).rejects.toThrow("Uploaded file not found");

    expect((await delivery.list("second")).items).toEqual([]);
    await delivery.close();
  });

  it("a direct message records its upload before the provider gets it", async () => {
    const upload = await saveUpload();
    const delivery = createDelivery();
    let recordedAtSend: OwnerRow[] = [];

    await delivery.sendDirect(
      { recipientId: "chat", prompt: [{ type: "text", text: "Look" }, upload] },
      async () => {
        recordedAtSend = ownerRows();
        return { disposition: "turn_started", started: Promise.resolve() };
      },
    );

    expect(recordedAtSend).toEqual([
      { upload_id: upload.id, agent_id: "chat", needed_at: START, released_at: null },
    ]);
    await delivery.close();
  });

  it("a direct message goes out when its upload cannot be recorded", async () => {
    const upload = await saveUpload();
    const delivery = createDelivery();
    breakOwnerTable();

    await expect(
      delivery.sendDirect(
        { recipientId: "chat", prompt: [{ type: "text", text: "Look" }, upload] },
        async () => ({ disposition: "turn_started", started: Promise.resolve() }),
      ),
    ).resolves.toMatchObject({ disposition: "turn_started" });

    await delivery.close();
  });

  it("a direct message with a removed upload fails before the provider gets it", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "first", uploads: [upload] });
    await owners.releaseChat("first");
    const delivery = createDelivery();
    let sends = 0;

    await expect(
      delivery.sendDirect(
        { recipientId: "second", prompt: "Look", uploadedImages: [upload] },
        async () => {
          sends += 1;
          return { disposition: "turn_started", started: Promise.resolve() };
        },
      ),
    ).rejects.toThrow("Uploaded file not found");

    expect(sends).toBe(0);
    await delivery.close();
  });
});

describe("owner table", () => {
  it("opens in a daemon that does not know it, and does not migrate a second time", async () => {
    const upload = await saveUpload();
    owners.claim({ agentId: "chat", uploads: [upload] });
    const rows = ownerRows();
    await owners.close();
    database.close();

    openDaemonDatabase({
      path: join(home, "paseo.db"),
      modules: [],
      logger: createTestLogger(),
    }).close();

    database = openDatabase();
    owners = openOwners();
    expect(ownerRows()).toEqual(rows);
    expect(
      database.read((sql) =>
        sql.all("SELECT version FROM schema_versions WHERE module = 'upload_owners'"),
      ),
    ).toEqual([{ version: 1 }]);
  });
});
