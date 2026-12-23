import type pino from "pino";
import type { Dirent } from "fs";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { join } from "path";
import { inferAudioExtension, sanitizeForFilename } from "./audio-utils.js";
import { resolveRecordingsDebugDir } from "./recordings-debug.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Retention deletes user files, so it accepts only names the writers below produce.
// Session ids are UUIDs: recordings moved to a folder with any other name are kept.
const SESSION_FOLDER_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const RECORDING_NAME =
  /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_[a-zA-Z0-9_-]{1,64}(\.wav)?$/;
const RECORDING_FOLDER_FILE_NAME = /^(chunk_\d{6,}\.pcm|combined\.wav)$/;

let announcedDir: string | null = null;
let activeCleanup: Promise<void> | null = null;

export interface DictationDebugAudioMetadata {
  sessionId: string;
  dictationId: string;
  format: string;
}

export interface DictationDebugChunkWriter {
  folder: string;
  writeChunk: (seq: number, pcm16: Buffer) => Promise<void>;
}

export function createDictationDebugChunkWriter(
  metadata: Pick<DictationDebugAudioMetadata, "sessionId" | "dictationId">,
  logger: pino.Logger,
): DictationDebugChunkWriter | null {
  const debugDir = resolveRecordingsDebugDir("DICTATION_DEBUG_AUDIO_DIR");
  if (!debugDir) {
    return null;
  }

  if (announcedDir !== debugDir) {
    logger.info({ debugDir }, "Dictation audio capture enabled");
    announcedDir = debugDir;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const folder = join(
    debugDir,
    sanitizeForFilename(metadata.sessionId, "session"),
    `${timestamp}_${sanitizeForFilename(metadata.dictationId, "dictation")}`,
  );

  let folderCreated = false;

  return {
    folder,
    writeChunk: async (seq: number, pcm16: Buffer) => {
      if (!folderCreated) {
        await mkdir(folder, { recursive: true });
        folderCreated = true;
      }
      const paddedSeq = String(seq).padStart(6, "0");
      const filePath = join(folder, `chunk_${paddedSeq}.pcm`);
      await writeFile(filePath, pcm16);
    },
  };
}

export async function maybePersistDictationDebugAudio(
  audio: Buffer,
  metadata: DictationDebugAudioMetadata,
  logger: pino.Logger,
  chunkWriterFolder?: string | null,
): Promise<string | null> {
  const debugDir = resolveRecordingsDebugDir("DICTATION_DEBUG_AUDIO_DIR");
  if (!debugDir) {
    return null;
  }

  if (announcedDir !== debugDir) {
    logger.info({ debugDir }, "Dictation audio capture enabled");
    announcedDir = debugDir;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const folder =
    chunkWriterFolder ?? join(debugDir, sanitizeForFilename(metadata.sessionId, "session"));
  await mkdir(folder, { recursive: true });

  const filename = chunkWriterFolder
    ? `combined.${inferAudioExtension(metadata.format)}`
    : `${timestamp}_${sanitizeForFilename(metadata.dictationId, "dictation")}.${inferAudioExtension(metadata.format)}`;
  const filePath = join(folder, filename);
  await writeFile(filePath, audio);
  return filePath;
}

/** Never rejects. A call during a running clean-up joins it. */
export function removeExpiredDictationDebugAudio(logger: pino.Logger): Promise<void> {
  activeCleanup ??= applyRetention(logger).finally(() => {
    activeCleanup = null;
  });
  return activeCleanup;
}

async function applyRetention(logger: pino.Logger): Promise<void> {
  // The fallback debug dir is shared with the STT and TTS recordings, so only an explicit dir counts.
  const hasExplicitDir = Boolean(process.env.DICTATION_DEBUG_AUDIO_DIR?.trim());
  const debugDir = hasExplicitDir ? resolveRecordingsDebugDir("DICTATION_DEBUG_AUDIO_DIR") : null;
  const retentionDays = Number(process.env.DICTATION_DEBUG_AUDIO_RETENTION_DAYS);
  const hasRetention = Number.isFinite(retentionDays) && retentionDays > 0;
  if (!debugDir || !hasRetention) {
    return;
  }

  const cutoffMs = Date.now() - retentionDays * DAY_MS;
  const failures: unknown[] = [];
  try {
    for (const entry of await readdir(debugDir, { withFileTypes: true })) {
      if (entry.isDirectory() && SESSION_FOLDER_NAME.test(entry.name)) {
        await removeExpiredRecordings(join(debugDir, entry.name), cutoffMs, failures);
      }
    }
  } catch (error) {
    // The first recording creates the debug dir.
    if (!hasErrorCode(error, "ENOENT")) {
      failures.push(error);
    }
  }

  if (failures.length > 0) {
    logger.warn(
      { err: failures[0], failureCount: failures.length, debugDir },
      "Failed to remove some expired dictation audio",
    );
  }
}

async function removeExpiredRecordings(
  sessionFolder: string,
  cutoffMs: number,
  failures: unknown[],
): Promise<void> {
  try {
    const entries = await readdir(sessionFolder, { withFileTypes: true });
    const expired = entries.filter((entry) => isExpiredRecording(entry, cutoffMs));
    for (const recording of expired) {
      await removeRecording(join(sessionFolder, recording.name), recording).catch((error) => {
        failures.push(error);
      });
    }
    if (expired.length > 0) {
      await removeFolderIfEmpty(sessionFolder);
    }
  } catch (error) {
    failures.push(error);
  }
}

function isExpiredRecording(entry: Dirent, cutoffMs: number): boolean {
  const match = RECORDING_NAME.exec(entry.name);
  if (!match) {
    return false;
  }
  const [, date, hours, minutes, seconds, milliseconds, wavExtension] = match;
  // Both checks are false for a symbolic link.
  const hasWriterEntryType = wavExtension ? entry.isFile() : entry.isDirectory();
  const recordedAtMs = Date.parse(`${date}T${hours}:${minutes}:${seconds}.${milliseconds}Z`);
  return hasWriterEntryType && recordedAtMs < cutoffMs;
}

async function removeRecording(path: string, recording: Dirent): Promise<void> {
  if (recording.isFile()) {
    await unlink(path);
    return;
  }

  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isFile() && RECORDING_FOLDER_FILE_NAME.test(entry.name)) {
      await unlink(join(path, entry.name));
    }
  }
  await removeFolderIfEmpty(path);
}

async function removeFolderIfEmpty(folder: string): Promise<void> {
  try {
    await rmdir(folder);
  } catch (error) {
    if (!hasErrorCode(error, "ENOTEMPTY")) {
      throw error;
    }
  }
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
