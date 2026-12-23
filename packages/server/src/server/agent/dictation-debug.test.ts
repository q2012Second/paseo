import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import {
  createDictationDebugChunkWriter,
  maybePersistDictationDebugAudio,
  removeExpiredDictationDebugAudio,
} from "./dictation-debug.js";

const NOW = new Date("2026-03-20T12:00:00.000Z");
const OLD = new Date("2026-03-01T12:00:00.000Z");
const RECENT = new Date("2026-03-15T12:00:00.000Z");
const RETENTION_DAYS = "14";

const SESSION_A = "0b6f6c1e-3f0a-4c55-9d7e-1a2b3c4d5e6f";
const SESSION_B = "7d1f2a3b-8c4d-4e5f-a6b7-c8d9e0f1a2b3";

const cannotEnforceFilePermissions = process.platform === "win32" || process.getuid?.() === 0;

describe("dictation debug audio retention", () => {
  let root: string;
  let debugDir: string;
  let warnings: string[];
  let logger: pino.Logger;

  beforeEach(async () => {
    root = await createTempDir("dictation-retention-", { cleanup: "manual" });
    debugDir = path.join(root, "recordings");
    warnings = [];
    logger = pino({ level: "warn" }, { write: (line: string) => warnings.push(line) });
    vi.stubEnv("PASEO_DICTATION_DEBUG", "false");
    vi.stubEnv("DICTATION_DEBUG_AUDIO_DIR", debugDir);
    vi.stubEnv("DICTATION_DEBUG_AUDIO_RETENTION_DAYS", RETENTION_DAYS);
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await removeTempDir(root);
  });

  async function record(
    recordedAt: Date,
    sessionId: string,
    dictationId = "dictation",
  ): Promise<string> {
    vi.setSystemTime(recordedAt);
    const writer = createDictationDebugChunkWriter({ sessionId, dictationId }, logger);
    if (!writer) {
      throw new Error("Dictation audio capture is off");
    }
    await writer.writeChunk(0, Buffer.from("first"));
    await writer.writeChunk(1, Buffer.from("second"));
    await maybePersistDictationDebugAudio(
      Buffer.from("combined"),
      { sessionId, dictationId, format: "audio/wav" },
      logger,
      writer.folder,
    );
    vi.setSystemTime(NOW);
    return writer.folder;
  }

  async function recordFlatFile(recordedAt: Date, sessionId: string): Promise<string> {
    vi.setSystemTime(recordedAt);
    const file = await maybePersistDictationDebugAudio(
      Buffer.from("combined"),
      { sessionId, dictationId: "flat", format: "audio/wav" },
      logger,
    );
    if (!file) {
      throw new Error("Dictation audio capture is off");
    }
    vi.setSystemTime(NOW);
    return file;
  }

  it("removes recordings older than the limit and keeps newer ones", async () => {
    const oldFolder = await record(OLD, SESSION_A);
    const oldFile = await recordFlatFile(OLD, SESSION_A);
    const recentFolder = await record(RECENT, SESSION_A);
    const recentFile = await recordFlatFile(RECENT, SESSION_A);

    await removeExpiredDictationDebugAudio(logger);

    expect(existsSync(oldFolder)).toBe(false);
    expect(existsSync(oldFile)).toBe(false);
    expect((await readdir(recentFolder)).sort()).toEqual([
      "chunk_000000.pcm",
      "chunk_000001.pcm",
      "combined.wav",
    ]);
    expect(existsSync(recentFile)).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("removes a session folder only when its last recording expired", async () => {
    await record(OLD, SESSION_A);
    await record(OLD, SESSION_B, "old");
    await record(RECENT, SESSION_B, "recent");

    await removeExpiredDictationDebugAudio(logger);

    expect(await readdir(debugDir)).toEqual([SESSION_B]);
  });

  it("keeps files and folders that the writer did not name", async () => {
    const expired = await record(OLD, SESSION_A);
    const recordingName = path.basename(expired);
    const sessionFolder = path.dirname(expired);
    const foreignFiles = [
      path.join(debugDir, "notes.txt"),
      path.join(debugDir, `${recordingName}.wav`),
      path.join(sessionFolder, "notes.txt"),
      path.join(sessionFolder, `${recordingName}.txt`),
      path.join(expired, "notes.txt"),
    ];
    const foreignFolders = [
      path.join(debugDir, "empty"),
      path.join(debugDir, "favorites", recordingName),
      path.join(sessionFolder, "2026-03-01"),
    ];
    await Promise.all(foreignFiles.map((file) => writeFile(file, "mine")));
    await Promise.all(foreignFolders.map((folder) => mkdir(folder, { recursive: true })));

    await removeExpiredDictationDebugAudio(logger);

    expect([...foreignFiles, ...foreignFolders].filter((entry) => !existsSync(entry))).toEqual([]);
    expect(await readdir(expired)).toEqual(["notes.txt"]);
  });

  it.skipIf(process.platform === "win32")("keeps symbolic links and their targets", async () => {
    const outside = path.join(root, "outside");
    const recording = await record(OLD, SESSION_A);
    const recordingName = path.basename(recording);
    const outsideSession = path.join(outside, "session");
    await mkdir(outside);
    await rename(path.dirname(recording), outsideSession);
    const linkedSession = path.join(debugDir, SESSION_A);
    await symlink(outsideSession, linkedSession);

    const linkedRecording = path.join(debugDir, SESSION_B, recordingName);
    await mkdir(path.dirname(linkedRecording));
    await symlink(path.join(outsideSession, recordingName), linkedRecording);

    const expired = await record(OLD, SESSION_B, "expired");
    const linkedChunk = path.join(expired, "chunk_000002.pcm");
    await symlink(path.join(outsideSession, recordingName, "chunk_000000.pcm"), linkedChunk);

    await removeExpiredDictationDebugAudio(logger);

    expect((await readdir(debugDir)).sort()).toEqual([SESSION_A, SESSION_B]);
    expect(existsSync(linkedRecording)).toBe(true);
    expect(await readdir(expired)).toEqual(["chunk_000002.pcm"]);
    expect((await readdir(path.join(outsideSession, recordingName))).sort()).toEqual([
      "chunk_000000.pcm",
      "chunk_000001.pcm",
      "combined.wav",
    ]);
  });

  it.each([undefined, "", "  ", "0", "-3", "abc", "14 days", "Infinity"])(
    "removes nothing when the limit is %j",
    async (retentionDays) => {
      vi.stubEnv("DICTATION_DEBUG_AUDIO_RETENTION_DAYS", retentionDays);
      const recording = await record(OLD, SESSION_A);

      await removeExpiredDictationDebugAudio(logger);

      expect(await readdir(recording)).toHaveLength(3);
      expect(warnings).toEqual([]);
    },
  );

  it("does nothing before the first recording created the directory", async () => {
    await removeExpiredDictationDebugAudio(logger);

    expect(existsSync(debugDir)).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("lets two dictations start at the same time", async () => {
    await record(OLD, SESSION_A);

    await Promise.all([
      removeExpiredDictationDebugAudio(logger),
      removeExpiredDictationDebugAudio(logger),
    ]);

    expect(await readdir(debugDir)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it.skipIf(cannotEnforceFilePermissions)(
    "logs unreadable folders once and still removes the other recordings",
    async () => {
      const unreadableRecording = await record(OLD, SESSION_A, "a-unreadable");
      const readableRecording = await record(OLD, SESSION_A, "b-readable");
      const unreadableSession = path.dirname(await record(OLD, SESSION_B));
      await chmod(unreadableRecording, 0o000);
      await chmod(unreadableSession, 0o000);

      await removeExpiredDictationDebugAudio(logger);
      await chmod(unreadableRecording, 0o700);
      await chmod(unreadableSession, 0o700);

      expect(existsSync(readableRecording)).toBe(false);
      expect(await readdir(unreadableRecording)).toHaveLength(3);
      expect(await readdir(unreadableSession)).toHaveLength(1);
      expect(warnings).toHaveLength(1);
      expect(JSON.parse(warnings[0])).toMatchObject({ failureCount: 2, err: { code: "EACCES" } });
    },
  );
});
