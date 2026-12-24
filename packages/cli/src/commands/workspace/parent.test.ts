import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceCommand } from "./index.js";
import { runParentCommand } from "./parent.js";

const setWorkspaceParent = vi.fn(
  async (_workspaceId: string, parentWorkspaceId: string | null) => ({
    parentWorkspaceId,
  }),
);
const getLastServerInfoMessage = vi.fn(() => ({ features: { workspaceParent: true } }));
const close = vi.fn(async () => undefined);

vi.mock("../../utils/client.js", () => ({
  buildDaemonConnectionCommandError: vi.fn(({ error }: { error: unknown }) => error),
  connectToDaemon: vi.fn(async () => ({ setWorkspaceParent, getLastServerInfoMessage, close })),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const options = { daemonTarget: { kind: "instance" as const, home: "/tmp/workspace-test" } };
const setParent = (parentId?: string) =>
  runParentCommand("ws-child", parentId, options, {} as never);

describe("workspace parent", () => {
  it("sets the parent and prints it", async () => {
    expect((await setParent("ws-parent")).data).toEqual({
      workspaceId: "ws-child",
      parentWorkspaceId: "ws-parent",
    });
    expect(setWorkspaceParent).toHaveBeenCalledWith("ws-child", "ws-parent");
    expect(close).toHaveBeenCalled();
  });

  it("clears the parent when no parent id is given", async () => {
    expect((await setParent()).data).toEqual({ workspaceId: "ws-child", parentWorkspaceId: null });
    expect(setWorkspaceParent).toHaveBeenCalledWith("ws-child", null);
  });

  it("passes the host's refusal of an empty parent id on instead of clearing", async () => {
    setWorkspaceParent.mockRejectedValueOnce(new Error("Parent workspace not found"));

    await expect(setParent("")).rejects.toEqual({
      code: "WORKSPACE_PARENT_FAILED",
      message: "Parent workspace not found",
    });
    expect(setWorkspaceParent).toHaveBeenCalledWith("ws-child", "");
    expect(close).toHaveBeenCalled();
  });

  it("asks to update a host that cannot set a parent", async () => {
    getLastServerInfoMessage.mockReturnValueOnce({ features: {} } as never);

    await expect(setParent("ws-parent")).rejects.toMatchObject({
      code: "DAEMON_UPDATE_REQUIRED",
      message: expect.stringContaining("Update the host"),
    });
    expect(setWorkspaceParent).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it("refuses a third argument", async () => {
    const workspace = createWorkspaceCommand()
      .exitOverride()
      .configureOutput({ writeErr: () => undefined });
    workspace.commands.find((command) => command.name() === "parent")?.exitOverride();

    await expect(
      workspace.parseAsync(["parent", "ws-child", "ws-parent", "ws-extra"], { from: "user" }),
    ).rejects.toMatchObject({ code: "commander.excessArguments" });
    expect(setWorkspaceParent).not.toHaveBeenCalled();
  });
});
