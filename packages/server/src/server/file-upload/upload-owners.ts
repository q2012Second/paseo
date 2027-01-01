import { lstat, rm } from "node:fs/promises";
import type { Logger } from "pino";
import type { AgentStorage } from "../agent/agent-storage.js";
import type { DaemonDatabase, SchemaModule, WriteSql } from "../database/index.js";
import { isUploadId, uploadDirectory } from "../attachment-files.js";
import { UploadedFileNotFoundError, type SentUpload } from "./index.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const ARCHIVED_CHAT_RETENTION_MS = 365 * DAY_MS;

const SCHEMA_V1 = `
CREATE TABLE upload_owners (
  upload_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  needed_at INTEGER NOT NULL,
  owners_known_since INTEGER NOT NULL,
  released_at INTEGER,
  PRIMARY KEY (upload_id, agent_id)
);

CREATE INDEX upload_owners_agent_idx ON upload_owners (agent_id);
`;

export const uploadOwnersSchema: SchemaModule = {
  name: "upload_owners",
  migrations: [{ up: (sql) => sql.exec(SCHEMA_V1) }],
};

interface OwnerRow {
  upload_id: string;
  agent_id: string;
  /** The last time the chat was known to need the upload. */
  needed_at: number;
  /**
   * An upload stored before this time can have an owner that nobody recorded. The same in every row
   * of an upload.
   */
  owners_known_since: number;
  /** When the chat was deleted. Null while it can still need the upload. */
  released_at: number | null;
}

const SELECT_ROWS =
  "SELECT upload_id, agent_id, needed_at, owners_known_since, released_at FROM upload_owners";

export interface UploadClaim {
  agentId: string;
  uploads: readonly SentUpload[];
}

export interface UploadOwnersOptions {
  database: DaemonDatabase;
  paseoHome: string;
  agentStorage: Pick<AgentStorage, "getMany">;
  /** An archived chat that is open or has queued messages still needs its uploads. */
  isInUse(agentId: string): boolean;
  logger: Pick<Logger, "warn">;
  now?: () => number;
  schedule?: (tick: () => void, intervalMs: number) => () => void;
}

export interface UploadOwners {
  /**
   * Records that a chat needs these uploads. Call it before the message is accepted. It throws
   * only when this run removed an upload, and it is synchronous so no remove can come in between.
   */
  claim(input: UploadClaim): void;
  /**
   * Starts the 365 days of a chat again. Call it before a restore: the record says archived until
   * the provider is done. Synchronous, and never throws.
   */
  keep(agentId: string): void;
  /** Removes the uploads that only deleted chats needed. Never rejects. */
  releaseChat(agentId: string): Promise<void>;
  /** Removes the uploads that no chat needs. Joins a running sweep. Never rejects. */
  sweep(): Promise<void>;
  start(): void;
  /** Call before the database closes. Ends after the remove that runs now. */
  close(): Promise<void>;
}

/**
 * Owns which chats need an upload, and removes the uploads that none needs any more. A chat that
 * nobody knows keeps its uploads: only a recorded delete or an old archive lets go of them.
 */
export function createUploadOwners(options: UploadOwnersOptions): UploadOwners {
  const { database, paseoHome, agentStorage, isInUse, logger } = options;
  const now = options.now ?? Date.now;
  const schedule =
    options.schedule ??
    ((tick, intervalMs) => {
      const timer = setInterval(tick, intervalMs);
      timer.unref();
      return () => clearInterval(timer);
    });
  const startedAt = now();
  const removed = new Set<string>();
  const pending = new Set<Promise<void>>();
  let unsaved: Array<Pick<OwnerRow, "upload_id" | "agent_id" | "needed_at">> = [];
  let closing = false;
  let runningSweep: Promise<void> | null = null;
  let cancelSchedule: (() => void) | null = null;

  /** Saves the unsaved claims in the same transaction, so no remove is decided without them. */
  function write<T>(fn: (sql: WriteSql) => T): T {
    const result = database.write((sql) => {
      for (const row of unsaved) {
        sql.run(
          `INSERT INTO upload_owners (upload_id, agent_id, needed_at, owners_known_since)
           VALUES (?, ?, ?, COALESCE(
             (SELECT MIN(owners_known_since) FROM upload_owners WHERE upload_id = ?), ?))
           ON CONFLICT (upload_id, agent_id) DO UPDATE
             SET needed_at = excluded.needed_at, released_at = NULL`,
          row.upload_id,
          row.agent_id,
          row.needed_at,
          row.upload_id,
          startedAt,
        );
      }
      return fn(sql);
    });
    unsaved = [];
    return result;
  }

  /** Never throws: a message does not wait for its rows. The next write tries them again. */
  function saveClaims(): void {
    if (unsaved.length === 0) return;
    try {
      write(() => {});
    } catch (error) {
      logger.warn({ err: error }, "Failed to save the owners of an uploaded file");
    }
  }

  function claim({ agentId, uploads }: UploadClaim): void {
    const claimed = uploads.filter(({ id }) => isUploadId(id));
    for (const upload of claimed) {
      if (removed.has(upload.id)) throw new UploadedFileNotFoundError(upload.fileName);
    }
    for (const { id } of claimed) {
      unsaved.push({ upload_id: id, agent_id: agentId, needed_at: now() });
    }
    saveClaims();
  }

  function markNeeded(sql: WriteSql, agentId: string): void {
    sql.run("UPDATE upload_owners SET needed_at = ? WHERE agent_id = ?", now(), agentId);
  }

  function keep(agentId: string): void {
    try {
      write((sql) => markNeeded(sql, agentId));
    } catch (error) {
      logger.warn({ err: error, agentId }, "Failed to keep the uploads of a restored chat");
    }
  }

  /**
   * Removes the uploads in these rows that every owner let go of. A row goes after its folder, so the
   * next sweep tries again after a failure or a crash.
   */
  async function removeUploads(
    rows: readonly OwnerRow[],
    hasLetGo: (row: OwnerRow) => boolean,
  ): Promise<void> {
    for (const uploadId of new Set(rows.filter(hasLetGo).map((row) => row.upload_id))) {
      if (closing) return;
      if (removed.has(uploadId)) continue;
      // Read again: a chat can have taken the upload while the remove before this one ran.
      const owners = write((sql) =>
        sql.all<OwnerRow>(`${SELECT_ROWS} WHERE upload_id = ?`, uploadId),
      );
      if (!owners.every(hasLetGo)) continue;
      removed.add(uploadId);
      if (await removeFolder(owners[0])) {
        write((sql) => sql.run("DELETE FROM upload_owners WHERE upload_id = ?", uploadId));
      } else {
        removed.delete(uploadId);
      }
    }
  }

  /** Returns false when it leaves something in place. Never rejects. */
  async function removeFolder(upload: OwnerRow): Promise<boolean> {
    const uploadId = upload.upload_id;
    if (!isUploadId(uploadId)) return false;
    const folder = uploadDirectory(paseoHome, uploadId);
    try {
      const stats = await lstat(folder);
      if (!stats.isDirectory()) {
        logger.warn({ uploadId }, "Left an upload in place because it is not a folder");
        return false;
      }
      // Some file systems report no creation time.
      const storedAt =
        stats.birthtimeMs > 0 ? Math.min(stats.birthtimeMs, stats.mtimeMs) : stats.mtimeMs;
      if (storedAt < upload.owners_known_since) return false;
      await rm(folder, { recursive: true, force: true });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
      logger.warn({ err: error, uploadId }, "Failed to remove an uploaded file");
      return false;
    }
  }

  async function removeForDeletedChat(agentId: string): Promise<void> {
    try {
      const rows = write((sql) => {
        sql.run("UPDATE upload_owners SET released_at = ? WHERE agent_id = ?", now(), agentId);
        return sql.all<OwnerRow>(`${SELECT_ROWS} WHERE agent_id = ?`, agentId);
      });
      await removeUploads(rows, (row) => row.released_at !== null);
    } catch (error) {
      logger.warn({ err: error, agentId }, "Failed to clean up the uploads of a deleted chat");
    }
  }

  async function removeUnneeded(): Promise<void> {
    try {
      const agents = database.read((sql) =>
        sql.all<{ agent_id: string }>(
          "SELECT DISTINCT agent_id FROM upload_owners WHERE released_at IS NULL",
        ),
      );
      const records = await agentStorage.getMany(agents.map((agent) => agent.agent_id));
      const archivedAt = new Map(
        Array.from(records.values(), (record) => [record.id, record.archivedAt]),
      );
      const timestamp = now();
      const isLongArchived = (row: OwnerRow): boolean => {
        // No record or an unreadable date gives NaN, which keeps the upload. The archive date alone
        // can be too old: a chat archived with its parent can get the date of the parent.
        const since = Math.max(Date.parse(archivedAt.get(row.agent_id) ?? ""), row.needed_at);
        return timestamp - since > ARCHIVED_CHAT_RETENTION_MS && !isInUse(row.agent_id);
      };
      const rows = write((sql) => {
        const saved = sql.all<OwnerRow>(SELECT_ROWS);
        for (const agentId of new Set(saved.map((row) => row.agent_id))) {
          const isLive = archivedAt.has(agentId) && !archivedAt.get(agentId);
          if (isLive || isInUse(agentId)) markNeeded(sql, agentId);
        }
        return saved;
      });
      await removeUploads(rows, (row) => row.released_at !== null || isLongArchived(row));
    } catch (error) {
      logger.warn({ err: error }, "Upload cleanup failed");
    }
  }

  function track(operation: Promise<void>): Promise<void> {
    pending.add(operation);
    return operation.finally(() => pending.delete(operation));
  }

  function sweep(): Promise<void> {
    runningSweep ??= track(removeUnneeded()).finally(() => {
      runningSweep = null;
    });
    return runningSweep;
  }

  return {
    claim,
    keep,
    releaseChat: (agentId) => track(removeForDeletedChat(agentId)),
    sweep,
    start() {
      if (cancelSchedule) return;
      cancelSchedule = schedule(() => void sweep(), DAY_MS);
      void sweep();
    },
    async close() {
      closing = true;
      cancelSchedule?.();
      cancelSchedule = null;
      // Before the wait: the caller can give up on a slow remove and close the database.
      saveClaims();
      await Promise.all(pending);
    },
  };
}
