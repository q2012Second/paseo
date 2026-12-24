import { describe, expect, it } from "vitest";
import type { WorkspaceStructureHostPlacement } from "@/projects/workspace-structure";
import {
  composeWorkspaceKeys,
  moveWithinOrder,
  planWorkspaceReorder,
  type WorkspaceOrderProject,
} from "./workspace-order";

function host(serverId: string, workspaceOrder?: string[]): WorkspaceStructureHostPlacement {
  return {
    serverId,
    projectId: `${serverId}-project`,
    iconWorkingDir: "/repo",
    worktreeSupport: "supported",
    workspaceOrder,
  };
}

function plan(input: {
  project: WorkspaceOrderProject;
  deviceOrder: string[];
  droppedKeys: string[];
  hostSavesOrder?: (serverId: string) => boolean;
}) {
  return planWorkspaceReorder({ hostSavesOrder: () => true, ...input });
}

describe("moveWithinOrder", () => {
  it("refills the slots of the moved ids and leaves every other id in its slot", () => {
    expect(moveWithinOrder(["a", "hidden-1", "b", "hidden-2", "c"], ["c", "a", "b"])).toEqual([
      "c",
      "hidden-1",
      "a",
      "hidden-2",
      "b",
    ]);
  });

  it("ignores moved ids that the order does not hold", () => {
    expect(moveWithinOrder(["a", "b"], ["gone", "b", "a"])).toEqual(["b", "a"]);
  });
});

describe("composeWorkspaceKeys", () => {
  it("shows the host's order over a different device order, with a new workspace on top", () => {
    const project = {
      hosts: [host("h", ["a", "archived", "b", "c"])],
      workspaceKeys: ["h:new", "h:c", "h:b", "h:a"],
    };
    expect(composeWorkspaceKeys(project, ["h:c", "h:a", "h:b"])).toEqual([
      "h:new",
      "h:a",
      "h:b",
      "h:c",
    ]);
  });

  it("shows the host's order when the device holds none", () => {
    const project = { hosts: [host("h", ["a", "b"])], workspaceKeys: ["h:new", "h:b", "h:a"] };
    expect(composeWorkspaceKeys(project, [])).toEqual(["h:new", "h:a", "h:b"]);
  });

  it("keeps the device order for a host that stores none, in the device's slots", () => {
    const project = {
      hosts: [host("one", ["b", "a"]), host("two")],
      workspaceKeys: ["one:a", "one:b", "two:x", "two:y"],
    };
    expect(composeWorkspaceKeys(project, ["two:y", "one:a", "two:x", "one:b"])).toEqual([
      "two:y",
      "one:b",
      "two:x",
      "one:a",
    ]);
  });

  it("orders each host by its own list when both store one", () => {
    const project = {
      hosts: [host("one", ["b", "a"]), host("two", ["x", "y"])],
      workspaceKeys: ["one:a", "one:b", "two:x", "two:y"],
    };
    expect(composeWorkspaceKeys(project, ["two:y", "one:a", "two:x", "one:b"])).toEqual([
      "two:x",
      "one:b",
      "two:y",
      "one:a",
    ]);
  });

  it("does not mix the workspaces of hosts whose ids start the same", () => {
    const project = {
      hosts: [host("h", ["b", "a"]), host("h:2", ["y", "x"])],
      workspaceKeys: ["h:a", "h:2:x", "h:b", "h:2:y"],
    };
    expect(composeWorkspaceKeys(project, [])).toEqual(["h:b", "h:2:y", "h:a", "h:2:x"]);
  });

  it("keeps the device order when no host stores one", () => {
    const project = { hosts: [host("h")], workspaceKeys: ["h:c", "h:b", "h:a"] };
    expect(composeWorkspaceKeys(project, ["h:a", "h:b", "h:c"])).toEqual(["h:a", "h:b", "h:c"]);
  });
});

describe("planWorkspaceReorder", () => {
  it("keeps the slots of rows the drag list did not show, on the host and on the device", () => {
    const result = plan({
      project: {
        hosts: [host("h", ["a", "archived", "pinned", "b", "c"])],
        workspaceKeys: ["h:c", "h:b", "h:pinned", "h:a"],
      },
      deviceOrder: ["h:a", "h:pinned", "h:b", "h:c"],
      droppedKeys: ["h:c", "h:a", "h:b"],
    });
    expect(result?.hostWrites).toEqual([
      {
        serverId: "h",
        projectId: "h-project",
        workspaceOrder: ["c", "archived", "pinned", "a", "b"],
        previousWorkspaceOrder: ["a", "archived", "pinned", "b", "c"],
      },
    ]);
    expect(result?.deviceOrder).toEqual(["h:c", "h:pinned", "h:a", "h:b"]);
  });

  it("keeps the slots of parents and nested workspaces when siblings are dropped", () => {
    // p holds a, b and c; a holds a1.
    const result = plan({
      project: {
        hosts: [host("h", ["p", "a", "a1", "b", "c"])],
        workspaceKeys: ["h:p", "h:a", "h:a1", "h:b", "h:c"],
      },
      deviceOrder: [],
      droppedKeys: ["h:c", "h:a", "h:b"],
    });
    expect(result?.hostWrites[0].workspaceOrder).toEqual(["p", "c", "a1", "a", "b"]);
  });

  it("lists a new workspace where the drop put it", () => {
    const result = plan({
      project: {
        hosts: [host("h", ["a", "archived", "b"])],
        workspaceKeys: ["h:new", "h:b", "h:a"],
      },
      deviceOrder: ["h:a", "h:b"],
      droppedKeys: ["h:a", "h:new", "h:b"],
    });
    expect(result?.hostWrites[0].workspaceOrder).toEqual(["a", "new", "archived", "b"]);
    expect(result?.deviceOrder).toEqual(["h:a", "h:new", "h:b"]);
  });

  it("sends the whole device order with the first drag", () => {
    const result = plan({
      project: { hosts: [host("h")], workspaceKeys: ["h:d", "h:c", "h:b", "h:a"] },
      deviceOrder: ["h:a", "h:b", "h:c", "h:d"],
      droppedKeys: ["h:b", "h:a"],
    });
    expect(result?.hostWrites).toEqual([
      {
        serverId: "h",
        projectId: "h-project",
        workspaceOrder: ["b", "a", "c", "d"],
        previousWorkspaceOrder: undefined,
      },
    ]);
  });

  it("saves a drop that matches the device order but not the order on screen", () => {
    const result = plan({
      project: { hosts: [host("h", ["b", "a"])], workspaceKeys: ["h:b", "h:a"] },
      deviceOrder: ["h:a", "h:b"],
      droppedKeys: ["h:a", "h:b"],
    });
    expect(result?.hostWrites[0].workspaceOrder).toEqual(["a", "b"]);
  });

  it("saves nothing when the drop changes nothing on screen", () => {
    expect(
      plan({
        project: { hosts: [host("h", ["b", "a"])], workspaceKeys: ["h:b", "h:a"] },
        deviceOrder: ["h:a", "h:b"],
        droppedKeys: ["h:b", "h:a"],
      }),
    ).toBeNull();
  });

  it("writes only to a host whose own sequence changed", () => {
    const result = plan({
      project: {
        hosts: [host("one", ["a", "b"]), host("two", ["x"])],
        workspaceKeys: ["one:b", "one:a", "two:x"],
      },
      deviceOrder: ["one:a", "two:x", "one:b"],
      droppedKeys: ["one:b", "two:x", "one:a"],
    });
    expect(result?.hostWrites.map((write) => write.serverId)).toEqual(["one"]);
  });

  it("keeps a drag on the device when the host cannot store the order", () => {
    const result = plan({
      project: { hosts: [host("old")], workspaceKeys: ["old:b", "old:a"] },
      deviceOrder: ["old:a", "old:b"],
      droppedKeys: ["old:b", "old:a"],
      hostSavesOrder: () => false,
    });
    expect(result?.hostWrites).toEqual([]);
    expect(result?.deviceOrder).toEqual(["old:b", "old:a"]);
  });

  it("writes to a host that stores an order, also without its feature flag", () => {
    const result = plan({
      project: { hosts: [host("h", ["a", "b"])], workspaceKeys: ["h:b", "h:a"] },
      deviceOrder: ["h:a", "h:b"],
      droppedKeys: ["h:b", "h:a"],
      hostSavesOrder: () => false,
    });
    expect(result?.hostWrites.map((write) => write.workspaceOrder)).toEqual([["b", "a"]]);
  });
});
