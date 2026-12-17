import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { createTerminalId } from "@getpaseo/protocol/terminal-id";
import { writeJsonFileAtomic } from "../server/atomic-file.js";
import { TerminalIdInUseError } from "./terminal-id-in-use-error.js";
import type { DaemonTerminalManager } from "./worker-terminal-manager.js";

const StoredIdsSchema = z.array(z.string());

interface BackgroundTerminalsOptions {
  paseoHome: string;
  logger: Pick<Logger, "warn">;
}

/**
 * Marks terminals created with `background` for every session of this daemon. The worker never
 * sees the mark, so the worker protocol does not change. Terminals outlive the daemon, so the ids
 * are kept in `$PASEO_HOME/background-terminals.json` and reapplied to the adopted terminals.
 */
export async function withBackgroundTerminals(
  manager: DaemonTerminalManager,
  options: BackgroundTerminalsOptions,
): Promise<DaemonTerminalManager> {
  const file = path.join(options.paseoHome, "background-terminals.json");
  const backgroundTerminalIds = new Set<string>();
  let writing = Promise.resolve();

  // Chained so an older id set never lands after a newer one.
  function persist(): Promise<void> {
    writing = writing
      .then(() => writeJsonFileAtomic(file, [...backgroundTerminalIds]))
      .catch((error: unknown) => {
        options.logger.warn({ err: error, file }, "Cannot save background terminal ids");
      });
    return writing;
  }

  function track(id: string, session: { onExit(listener: () => void): unknown }): void {
    session.onExit(() => {
      backgroundTerminalIds.delete(id);
      void persist();
    });
  }

  const storedIds = await readStoredIds(file, options.logger);
  // A worker from a newer Paseo keeps running unadopted: keep its ids for the daemon that adopts it.
  const keepUnadopted = manager.getUnavailableError?.() != null;
  for (const id of storedIds) {
    const session = manager.getTerminal(id);
    if (!session) {
      if (keepUnadopted) backgroundTerminalIds.add(id);
      continue;
    }
    backgroundTerminalIds.add(id);
    track(id, session);
  }
  if (backgroundTerminalIds.size !== storedIds.length) await persist();

  return {
    ...manager,
    async createTerminal({ background, ...createOptions }) {
      if (!background) return manager.createTerminal(createOptions);
      // The manager announces a terminal before createTerminal resolves, so mark it first.
      const id = createOptions.id ?? createTerminalId();
      // Refused before the mark: undoing it below would unmark the terminal that has this id.
      if (backgroundTerminalIds.has(id) || manager.getTerminal(id)) {
        throw new TerminalIdInUseError();
      }
      backgroundTerminalIds.add(id);
      try {
        const session = await manager.createTerminal({ ...createOptions, id });
        track(id, session);
        await persist();
        return session;
      } catch (error) {
        backgroundTerminalIds.delete(id);
        throw error;
      }
    },
    isBackgroundTerminal(id) {
      return backgroundTerminalIds.has(id);
    },
  };
}

// A missing or unreadable file starts with no background terminals.
async function readStoredIds(file: string, logger: Pick<Logger, "warn">): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    logger.warn({ err: error, file }, "Cannot read background terminal ids");
    return [];
  }
  try {
    return StoredIdsSchema.parse(JSON.parse(text));
  } catch (error) {
    logger.warn({ err: error, file }, "Ignoring invalid background terminal ids");
    return [];
  }
}
