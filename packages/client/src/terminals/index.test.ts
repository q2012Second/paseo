import { expect, test } from "vitest";
import { createTerminalActions } from "./index.js";

test("an older host rejects terminal operations before sending requests", async () => {
  const unexpectedRequest = () => {
    throw new Error("Unexpected daemon request");
  };
  const terminals = createTerminalActions(
    {
      ensureConnected: () => {},
      hostFeatures: () => ({}),
      createTerminal: unexpectedRequest,
      listTerminals: unexpectedRequest,
      sendTerminalInput: unexpectedRequest,
      captureTerminal: unexpectedRequest,
      killTerminal: unexpectedRequest,
      renameTerminal: unexpectedRequest,
      observeTerminal: unexpectedRequest,
    },
    unexpectedRequest,
  );

  await expect(terminals.create({ workspaceId: "wks_existing" })).rejects.toThrow(
    "Update the host",
  );
  await expect(terminals.list({ workspaceId: "wks_existing" })).rejects.toThrow("Update the host");
  const terminal = terminals.ref("terminal-existing");
  expect(terminal.current()).toBeNull();
  expect(() => terminal.write("text")).toThrow("Update the host");
  expect(() => terminal.sendKeys(["Enter"])).toThrow("Update the host");
  expect(() => terminal.capture()).toThrow("Update the host");
  await expect(terminal.kill()).rejects.toThrow("Update the host");
  await expect(terminal.rename("title")).rejects.toThrow("Update the host");
  expect(() => terminal.subscribe(() => {})).toThrow("Update the host");
});

test("listed terminals say whether they are background", async () => {
  const unexpectedRequest = () => {
    throw new Error("Unexpected daemon request");
  };
  const terminals = createTerminalActions(
    {
      ensureConnected: () => {},
      hostFeatures: () => ({ workspaceTerminals: true, backgroundTerminals: true }),
      createTerminal: unexpectedRequest,
      listTerminals: async () => ({
        terminals: [
          { id: "shell", workspaceId: "wks_a", cwd: "/repo", name: "zsh" },
          { id: "run", workspaceId: "wks_a", cwd: "/repo", name: "run", background: true },
        ],
        requestId: "req-list",
      }),
      sendTerminalInput: unexpectedRequest,
      captureTerminal: unexpectedRequest,
      killTerminal: unexpectedRequest,
      renameTerminal: unexpectedRequest,
      observeTerminal: unexpectedRequest,
    },
    unexpectedRequest,
  );

  const { entries } = await terminals.list({ workspaceId: "wks_a" });

  expect(entries.map((entry) => [entry.id, entry.background])).toEqual([
    ["shell", false],
    ["run", true],
  ]);
});
