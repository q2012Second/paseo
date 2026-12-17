import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { createTempDirSync } from "../test-utils/temp-dir.js";
import { createTestLogger } from "../test-utils/test-logger.js";
import { withBackgroundTerminals } from "./background-terminals.js";
import type { TerminalExitInfo, TerminalSession } from "./terminal.js";
import type { DaemonTerminalManager } from "./worker-terminal-manager.js";

type CreateOptions = Parameters<DaemonTerminalManager["createTerminal"]>[0];

function createSession(id: string): TerminalSession & { exit(): void } {
  const exitListeners = new Set<(info: TerminalExitInfo) => void>();
  return {
    id,
    name: id,
    cwd: "/work/repo",
    workspaceId: "ws-a",
    send: vi.fn(),
    subscribe: () => vi.fn(),
    onExit: (listener) => {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    onCommandFinished: () => vi.fn(),
    onTitleChange: () => vi.fn(),
    onActivityChange: () => vi.fn(),
    getSize: () => ({ rows: 24, cols: 80 }),
    hasOutput: () => false,
    getReplayPreamble: () => "",
    getTitle: () => undefined,
    getActivity: () => null,
    setActivity: vi.fn(),
    clearActivityAttention: () => false,
    getExitInfo: () => null,
    kill: vi.fn(),
    killAndWait: vi.fn(async () => {}),
    exit: () => {
      for (const listener of exitListeners)
        listener({ exitCode: 0, signal: null, lastOutputLines: [] });
    },
  };
}

function createInnerManager(onCreate: (options: CreateOptions) => void = () => {}) {
  const sessions = new Map<string, ReturnType<typeof createSession>>();
  const manager: DaemonTerminalManager = {
    getTerminals: vi.fn(async () => [...sessions.values()]),
    createTerminal: vi.fn(async (options: CreateOptions) => {
      onCreate(options);
      const session = createSession(options.id ?? "generated");
      sessions.set(session.id, session);
      return session;
    }),
    registerCwdEnv: vi.fn(),
    validateTerminalActivityToken: vi.fn(() => "unknown" as const),
    getTerminal: vi.fn((id: string) => sessions.get(id)),
    replayTerminal: vi.fn(async () => null),
    setTerminalTitle: vi.fn(async () => true),
    setTerminalActivity: vi.fn(async () => true),
    clearTerminalAttention: vi.fn(async () => true),
    killTerminal: vi.fn(),
    killTerminalAndWait: vi.fn(async () => {}),
    captureTerminal: vi.fn(async () => ({ lines: [], totalLines: 0 })),
    listDirectories: vi.fn(() => ["/work/repo"]),
    killAll: vi.fn(),
    subscribeTerminalsChanged: vi.fn(() => vi.fn()),
    subscribeTerminalActivity: vi.fn(() => vi.fn()),
    subscribeTerminalWorkspaceContributionChanged: vi.fn(() => vi.fn()),
    adoptTerminals: vi.fn(async () => 0),
    closeTerminals: vi.fn(async () => {}),
    detach: vi.fn(async () => {}),
  };
  return { manager, sessions };
}

function createHome(): string {
  return createTempDirSync("paseo-background-terminals-");
}

function storePath(paseoHome: string): string {
  return path.join(paseoHome, "background-terminals.json");
}

function readStore(paseoHome: string): unknown {
  return JSON.parse(readFileSync(storePath(paseoHome), "utf8"));
}

function wrap(manager: DaemonTerminalManager, paseoHome = createHome()) {
  return withBackgroundTerminals(manager, { paseoHome, logger: createTestLogger() });
}

describe("withBackgroundTerminals", () => {
  test("never passes background to the inner manager", async () => {
    const received: CreateOptions[] = [];
    const { manager } = createInnerManager((options) => received.push(options));
    const terminals = await wrap(manager);

    await terminals.createTerminal({ cwd: "/work/repo", workspaceId: "ws-a", background: true });
    await terminals.createTerminal({ cwd: "/work/repo", workspaceId: "ws-a", background: false });
    await terminals.createTerminal({ cwd: "/work/repo", workspaceId: "ws-a" });

    expect(received).toHaveLength(3);
    for (const options of received) expect(Object.keys(options)).not.toContain("background");
  });

  test("marks a background terminal before the inner manager announces it", async () => {
    let markedDuringCreate: boolean | null = null;
    const { manager } = createInnerManager((options) => {
      markedDuringCreate = terminals.isBackgroundTerminal?.(options.id ?? "") ?? null;
    });
    const terminals = await wrap(manager);

    const session = await terminals.createTerminal({
      cwd: "/work/repo",
      workspaceId: "ws-a",
      background: true,
    });

    expect(markedDuringCreate).toBe(true);
    expect(terminals.isBackgroundTerminal?.(session.id)).toBe(true);
  });

  test("keeps the caller's id and leaves other terminals unmarked", async () => {
    const { manager } = createInnerManager();
    const terminals = await wrap(manager);

    const run = await terminals.createTerminal({
      id: "run",
      cwd: "/work/repo",
      workspaceId: "ws-a",
      background: true,
    });
    const shell = await terminals.createTerminal({
      id: "shell",
      cwd: "/work/repo",
      workspaceId: "ws-a",
    });

    expect(run.id).toBe("run");
    expect(terminals.isBackgroundTerminal?.("run")).toBe(true);
    expect(terminals.isBackgroundTerminal?.(shell.id)).toBe(false);
  });

  test("drops the mark when the terminal exits", async () => {
    const { manager, sessions } = createInnerManager();
    const terminals = await wrap(manager);

    const session = await terminals.createTerminal({
      cwd: "/work/repo",
      workspaceId: "ws-a",
      background: true,
    });
    sessions.get(session.id)?.exit();

    expect(terminals.isBackgroundTerminal?.(session.id)).toBe(false);
  });

  test("drops the mark when creation fails", async () => {
    let createdId = "";
    const { manager } = createInnerManager((options) => {
      createdId = options.id ?? "";
      throw new Error("worker unavailable");
    });
    const terminals = await wrap(manager);

    await expect(
      terminals.createTerminal({ cwd: "/work/repo", workspaceId: "ws-a", background: true }),
    ).rejects.toThrow("worker unavailable");

    expect(createdId).not.toBe("");
    expect(terminals.isBackgroundTerminal?.(createdId)).toBe(false);
  });

  test("a create with an id in use leaves the terminal that has it as it is", async () => {
    const { manager } = createInnerManager();
    const terminals = await wrap(manager);
    const options = { cwd: "/work/repo", workspaceId: "ws-a" };
    await terminals.createTerminal({ ...options, id: "run", background: true });
    await terminals.createTerminal({ ...options, id: "shell" });

    for (const id of ["run", "shell"]) {
      await expect(terminals.createTerminal({ ...options, id, background: true })).rejects.toThrow(
        "terminal_id_in_use",
      );
    }

    expect(terminals.isBackgroundTerminal?.("run")).toBe(true);
    expect(terminals.isBackgroundTerminal?.("shell")).toBe(false);
  });
});

describe("withBackgroundTerminals across a daemon restart", () => {
  test("keeps the mark on a terminal that survived the restart", async () => {
    const paseoHome = createHome();
    const before = createInnerManager();
    const first = await wrap(before.manager, paseoHome);
    await first.createTerminal({
      id: "run",
      cwd: "/work/repo",
      workspaceId: "ws-a",
      background: true,
    });
    await first.createTerminal({ id: "shell", cwd: "/work/repo", workspaceId: "ws-a" });

    // The next daemon adopts the same worker terminals.
    const after = createInnerManager();
    for (const id of ["run", "shell"]) after.sessions.set(id, createSession(id));
    const second = await wrap(after.manager, paseoHome);

    expect(second.isBackgroundTerminal?.("run")).toBe(true);
    expect(second.isBackgroundTerminal?.("shell")).toBe(false);

    after.sessions.get("run")?.exit();
    expect(second.isBackgroundTerminal?.("run")).toBe(false);
    await vi.waitFor(() => expect(readStore(paseoHome)).toEqual([]));
  });

  test("drops a stored id whose terminal did not survive", async () => {
    const paseoHome = createHome();
    writeFileSync(storePath(paseoHome), JSON.stringify(["run", "gone"]));
    const { manager, sessions } = createInnerManager();
    sessions.set("run", createSession("run"));

    const terminals = await wrap(manager, paseoHome);

    expect(terminals.isBackgroundTerminal?.("run")).toBe(true);
    expect(terminals.isBackgroundTerminal?.("gone")).toBe(false);
    expect(readStore(paseoHome)).toEqual(["run"]);
  });

  test("keeps the stored ids while a newer worker runs unadopted", async () => {
    const paseoHome = createHome();
    writeFileSync(storePath(paseoHome), JSON.stringify(["run"]));
    const { manager } = createInnerManager();
    manager.getUnavailableError = () => new Error("a newer terminal worker runs");

    await wrap(manager, paseoHome);

    expect(readStore(paseoHome)).toEqual(["run"]);
  });

  test("a failed write keeps the create and the mark", async () => {
    const paseoHome = createHome();
    // A directory where the file goes makes every write fail.
    mkdirSync(storePath(paseoHome));
    const terminals = await wrap(createInnerManager().manager, paseoHome);

    const session = await terminals.createTerminal({
      id: "run",
      cwd: "/work/repo",
      workspaceId: "ws-a",
      background: true,
    });

    expect(session.id).toBe("run");
    expect(terminals.isBackgroundTerminal?.("run")).toBe(true);
  });

  test("starts empty from a missing or unreadable store", async () => {
    const missingHome = createHome();
    const fromMissing = await wrap(createInnerManager().manager, missingHome);
    expect(fromMissing.isBackgroundTerminal?.("run")).toBe(false);

    for (const content of ["not json", JSON.stringify({ ids: ["run"] })]) {
      const paseoHome = createHome();
      writeFileSync(storePath(paseoHome), content);
      const { manager, sessions } = createInnerManager();
      sessions.set("run", createSession("run"));

      const terminals = await wrap(manager, paseoHome);

      expect(terminals.isBackgroundTerminal?.("run")).toBe(false);
    }
  });
});
