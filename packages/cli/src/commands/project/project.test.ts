import path from "node:path";
import {
  ProjectAddError,
  ProjectRemoveBlockedError,
} from "@getpaseo/client/internal/daemon-client-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveProjectPath, runCreateCommand } from "./create.js";
import { formatProjectRemoveBlockedMessage, runDeleteCommand } from "./delete.js";
import { createProjectCommand } from "./index.js";
import { runLsCommand } from "./ls.js";
import { runOrderCommand } from "./order.js";
import { resolveProjectName, runRenameCommand } from "./rename.js";

const project = {
  projectId: "project-1",
  projectDisplayName: "Paseo",
  projectCustomName: null,
  projectRootPath: "/tmp/paseo",
  projectKind: "git" as const,
};
const addProject = vi.fn(async () => ({ project, error: null }));
const listProjects = vi.fn(
  async (): Promise<{ projects: Array<typeof project & { workspaceOrder?: string[] }> }> => ({
    projects: [project],
  }),
);
const renameProject = vi.fn(async (_projectId: string, name: string | null) => ({
  customName: name,
}));
const removeProject = vi.fn(async () => ({ removedWorkspaceIds: ["workspace-1"] }));
function workspace(id: string, createdAt: string, background = false) {
  return {
    id,
    projectId: "project-1",
    projectDisplayName: "Paseo",
    name: `Chat ${id}`,
    workspaceKind: "directory",
    workspaceDirectory: "/tmp/paseo",
    status: "done",
    createdAt,
    background,
  };
}

const workspacePages = [
  [
    workspace("oldest", "2026-01-01T00:00:00.000Z"),
    workspace("newest", "2026-01-04T00:00:00.000Z"),
  ],
  [
    workspace("middle", "2026-01-02T00:00:00.000Z"),
    workspace("background", "2026-01-03T00:00:00.000Z", true),
  ],
];
const fetchWorkspaces = vi.fn(async (options: { page: { cursor?: string } }) =>
  options.page.cursor
    ? { entries: workspacePages[1], pageInfo: { nextCursor: null } }
    : { entries: workspacePages[0], pageInfo: { nextCursor: "page-2" } },
);
const setProjectWorkspaceOrder = vi.fn(
  async (_projectId: string, workspaceIds: string[]) => workspaceIds,
);
const getLastServerInfoMessage = vi.fn(() => ({
  features: { projectWorkspaceOrder: true },
}));
const close = vi.fn(async () => undefined);

vi.mock("../../utils/client.js", () => ({
  buildDaemonConnectionCommandError: vi.fn(({ error }: { error: unknown }) => error),
  connectToDaemon: vi.fn(async () => ({
    addProject,
    listProjects,
    renameProject,
    removeProject,
    fetchWorkspaces,
    setProjectWorkspaceOrder,
    getLastServerInfoMessage,
    close,
  })),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("project commands", () => {
  it("exposes the complete project lifecycle", () => {
    expect(createProjectCommand().commands.map((command) => command.name())).toEqual([
      "create",
      "ls",
      "rename",
      "order",
      "delete",
    ]);
  });

  describe("order", () => {
    const options = { daemonTarget: { kind: "instance" as const, home: "/tmp/project-test" } };
    const order = async (workspaceIds: string[]) =>
      (await runOrderCommand("project-1", workspaceIds, options, {} as never)).data.map(
        (row) => row.workspaceId,
      );

    it("lists every workspace in display order, new ones first", async () => {
      listProjects.mockResolvedValueOnce({
        projects: [{ ...project, workspaceOrder: ["oldest", "archived", "background"] }],
      });

      expect(await order([])).toEqual(["newest", "middle", "oldest", "background"]);
      expect(fetchWorkspaces).toHaveBeenCalledWith(
        expect.objectContaining({ filter: { projectId: "project-1", includeBackground: true } }),
      );
      expect(setProjectWorkspaceOrder).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalled();
    });

    it("gives the parent of each workspace, null without one", async () => {
      const [root] = workspacePages[0];
      fetchWorkspaces.mockResolvedValueOnce({
        entries: [
          root,
          { ...workspace("child", "2026-01-05T00:00:00.000Z"), parentWorkspaceId: root.id },
        ],
        pageInfo: { nextCursor: null },
      });

      const { data } = await runOrderCommand("project-1", [], options, {} as never);
      expect(data).toMatchObject([
        { workspaceId: "child", parentWorkspaceId: "oldest" },
        { workspaceId: "oldest", parentWorkspaceId: null },
      ]);
    });

    it("stores a full order and lists it", async () => {
      const full = ["middle", "background", "oldest", "newest"];

      expect(await order(full)).toEqual(full);
      expect(setProjectWorkspaceOrder).toHaveBeenCalledWith("project-1", full);
    });

    it("lists the order the host stored, not the one it was sent", async () => {
      const stored = ["newest", "oldest", "background", "middle"];
      setProjectWorkspaceOrder.mockResolvedValueOnce(stored);

      expect(await order(["middle", "background", "oldest", "newest"])).toEqual(stored);
    });

    it("sends a workspace that is named twice only once", async () => {
      await order(["oldest", "oldest"]);

      expect(setProjectWorkspaceOrder).toHaveBeenCalledWith("project-1", [
        "oldest",
        "newest",
        "background",
        "middle",
      ]);
    });

    it("puts the given workspaces first and keeps the others, archived ones included", async () => {
      listProjects.mockResolvedValueOnce({
        projects: [{ ...project, workspaceOrder: ["background", "archived", "oldest"] }],
      });

      expect(await order(["oldest"])).toEqual(["oldest", "newest", "middle", "background"]);
      expect(setProjectWorkspaceOrder).toHaveBeenCalledWith("project-1", [
        "oldest",
        "newest",
        "middle",
        "background",
        "archived",
      ]);
    });

    it("writes nothing when a workspace is not in the project", async () => {
      await expect(order(["oldest", "foreign"])).rejects.toMatchObject({
        code: "WORKSPACE_NOT_FOUND",
        message: "No active workspace in project project-1: foreign",
      });
      expect(setProjectWorkspaceOrder).not.toHaveBeenCalled();
    });

    it("rejects an unknown project", async () => {
      await expect(runOrderCommand("project-2", [], options, {} as never)).rejects.toMatchObject({
        code: "PROJECT_NOT_FOUND",
      });
    });

    it("asks to update a host that cannot store an order", async () => {
      getLastServerInfoMessage.mockReturnValueOnce({ features: {} } as never);

      await expect(order(["oldest"])).rejects.toMatchObject({
        code: "DAEMON_UPDATE_REQUIRED",
        message: expect.stringContaining("Update the host"),
      });
      expect(setProjectWorkspaceOrder).not.toHaveBeenCalled();
    });
  });

  it("creates a project from an absolute directory path", async () => {
    const result = await runCreateCommand(
      "relative/project",
      { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
      {} as never,
    );

    expect(addProject).toHaveBeenCalledWith(path.resolve("relative/project"));
    expect(result.data).toEqual({
      projectId: "project-1",
      name: "Paseo",
      kind: "git",
      path: "/tmp/paseo",
    });
    expect(close).toHaveBeenCalled();
  });

  it("reports why the host refused to create a project", async () => {
    addProject.mockRejectedValueOnce(
      new ProjectAddError({
        reason: "Directory not found: /tmp/gone",
        errorCode: "directory_not_found",
      }),
    );

    await expect(
      runCreateCommand(
        "/tmp/gone",
        { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
        {} as never,
      ),
    ).rejects.toEqual({
      code: "PROJECT_CREATE_FAILED",
      message: "Directory not found: /tmp/gone",
    });
    expect(close).toHaveBeenCalled();
  });

  it("resolves paths locally and leaves daemon-owned paths unchanged", () => {
    expect(resolveProjectPath({ cwd: "/home/user", pathArg: "repo" })).toBe(
      path.resolve("/home/user/repo"),
    );
    expect(resolveProjectPath({ cwd: "/home/user" })).toBe(path.resolve("/home/user"));
    expect(
      resolveProjectPath({ cwd: "/home/user", pathArg: "/srv/repo", daemonTarget: "host:6767" }),
    ).toBe("/srv/repo");
    expect(
      resolveProjectPath({ cwd: "/home/user", pathArg: "~/repo", daemonTarget: "host:6767" }),
    ).toBe("~/repo");
  });

  it("requires a daemon-owned path for an explicit target", () => {
    expect(() => resolveProjectPath({ cwd: "/home/user", daemonTarget: "host:6767" })).toThrow();
  });

  it("lists projects", async () => {
    const result = await runLsCommand(
      { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
      {} as never,
    );

    expect(listProjects).toHaveBeenCalled();
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.projectId).toBe("project-1");
  });

  it("renames and resets a project", async () => {
    expect(resolveProjectName({ name: "  New name  " })).toBe("New name");
    expect(resolveProjectName({ reset: true })).toBeNull();

    const result = await runRenameCommand(
      "project-1",
      "  New name  ",
      { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
      {} as never,
    );
    expect(renameProject).toHaveBeenCalledWith("project-1", "New name");
    expect(result.data).toEqual({ projectId: "project-1", name: "New name" });
  });

  it("rejects an empty project name", () => {
    expect(() => resolveProjectName({ name: "  " })).toThrow();
  });

  it("deletes a project", async () => {
    const result = await runDeleteCommand(
      "project-1",
      { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
      {} as never,
    );

    expect(removeProject).toHaveBeenCalledWith("project-1");
    expect(result.data).toEqual({
      projectId: "project-1",
      removedWorkspaceIds: ["workspace-1"],
    });
  });

  it("exposes --force on project delete and forwards it to removeProject", async () => {
    const deleteCommand = createProjectCommand().commands.find(
      (command) => command.name() === "delete",
    );
    expect(deleteCommand?.options.some((option) => option.long === "--force")).toBe(true);

    const result = await runDeleteCommand(
      "project-1",
      { daemonTarget: { kind: "instance", home: "/tmp/project-test" }, force: true },
      {} as never,
    );

    expect(removeProject).toHaveBeenCalledWith("project-1", { force: true });
    expect(result.data).toEqual({
      projectId: "project-1",
      removedWorkspaceIds: ["workspace-1"],
    });
  });

  it("surfaces PROJECT_REMOVE_BLOCKED with warnings and --force guidance when blocked", async () => {
    const blocked = [
      {
        workspaceId: "ws-dirty",
        warnings: [
          {
            code: "worktree.uncommitted_changes",
            params: { files: 2, additions: 5, deletions: 1 },
            message: "2 files have uncommitted changes that will be deleted.",
          },
          {
            message: "Preview is still running.",
            plugin: { id: "preview-guard", name: "Preview Guard" },
          },
        ],
      },
    ];
    removeProject.mockRejectedValueOnce(
      new ProjectRemoveBlockedError("2 files have uncommitted changes that will be deleted.", {
        projectId: "project-1",
        blocked,
        removedWorkspaceIds: [],
      }),
    );

    await expect(
      runDeleteCommand(
        "project-1",
        { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
        {} as never,
      ),
    ).rejects.toEqual({
      code: "PROJECT_REMOVE_BLOCKED",
      message: formatProjectRemoveBlockedMessage(blocked),
      details: {
        projectId: "project-1",
        blocked,
      },
    });

    const formatted = formatProjectRemoveBlockedMessage(blocked);
    expect(formatted).toContain("ws-dirty: 2 files have uncommitted changes that will be deleted.");
    expect(formatted).toContain("ws-dirty: Preview Guard: Preview is still running.");
    expect(formatted).toContain("Nothing was changed. Re-run with --force to remove anyway.");
  });

  it("reports already-archived workspaces when project delete is blocked partway", async () => {
    const blocked = [
      {
        workspaceId: "ws-second",
        warnings: [
          {
            code: "agents.running",
            params: { count: 1 },
            message: "1 agent is still running and will be stopped.",
          },
        ],
      },
    ];
    removeProject.mockRejectedValueOnce(
      new ProjectRemoveBlockedError("1 agent is still running and will be stopped.", {
        projectId: "project-1",
        blocked,
        removedWorkspaceIds: ["ws-first"],
      }),
    );

    await expect(
      runDeleteCommand(
        "project-1",
        { daemonTarget: { kind: "instance", home: "/tmp/project-test" } },
        {} as never,
      ),
    ).rejects.toEqual({
      code: "PROJECT_REMOVE_BLOCKED",
      message: formatProjectRemoveBlockedMessage(blocked, ["ws-first"]),
      details: {
        projectId: "project-1",
        blocked,
        removedWorkspaceIds: ["ws-first"],
      },
    });

    const formatted = formatProjectRemoveBlockedMessage(blocked, ["ws-first"]);
    expect(formatted).not.toContain("Nothing was changed.");
    expect(formatted).toContain(
      "Archived 1 workspace before removal stopped (ws-first); the project was kept.",
    );
  });
});
