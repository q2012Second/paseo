import { describe, expect, it } from "vitest";
import { composeWorkspaceKeys, type HostOrderWrite } from "@/projects/workspace-order";
import {
  reorderWorkspaces,
  type HostProjectOrder,
  type WorkspaceReorderPorts,
} from "./use-sidebar-workspace-reorder";

const VIEW_KEY = "project";

interface PendingSave {
  write: HostOrderWrite;
  accept(): void;
  refuse(message: string): void;
}

/** The stores and hosts a drag touches. A save stays open until the test answers it. */
class FakeSidebar implements WorkspaceReorderPorts {
  readonly saves: PendingSave[] = [];
  readonly failures: unknown[] = [];
  readonly refreshedHosts: string[] = [];
  readonly hostOrders: Map<string, string[] | undefined>;
  deviceOrder: string[];
  private readonly workspaceKeys: string[];

  constructor(input: {
    workspaceKeys: string[];
    deviceOrder: string[];
    hostOrders: Record<string, string[] | undefined>;
  }) {
    this.workspaceKeys = input.workspaceKeys;
    this.deviceOrder = input.deviceOrder;
    this.hostOrders = new Map(Object.entries(input.hostOrders));
  }

  getProject() {
    return {
      workspaceKeys: this.workspaceKeys,
      hosts: [...this.hostOrders].map(([serverId, workspaceOrder]) => ({
        serverId,
        projectId: `${serverId}-project`,
        iconWorkingDir: "/repo",
        worktreeSupport: "supported" as const,
        workspaceOrder,
      })),
    };
  }

  hostSavesOrder() {
    return true;
  }

  getDeviceOrder() {
    return this.deviceOrder;
  }

  setDeviceOrder(_projectViewKey: string, order: string[]) {
    this.deviceOrder = order;
  }

  getHostOrder(serverId: string) {
    return this.hostOrders.get(serverId);
  }

  setHostOrder({ serverId, workspaceOrder }: HostProjectOrder) {
    this.hostOrders.set(serverId, workspaceOrder);
  }

  saveHostOrder(write: HostOrderWrite) {
    return new Promise<void>((resolve, reject) => {
      this.saves.push({
        write,
        accept: resolve,
        refuse: (message) => reject(new Error(message)),
      });
    });
  }

  async refreshHost(serverId: string) {
    this.refreshedHosts.push(serverId);
  }

  reportFailure(error: unknown) {
    this.failures.push(error);
  }

  shown() {
    return composeWorkspaceKeys(this.getProject(), this.deviceOrder);
  }

  drop(droppedKeys: string[]) {
    return reorderWorkspaces(this, { projectViewKey: VIEW_KEY, droppedKeys });
  }
}

function oneHostSidebar() {
  return new FakeSidebar({
    workspaceKeys: ["h:c", "h:b", "h:a"],
    deviceOrder: ["h:a", "h:b", "h:c"],
    hostOrders: { h: ["a", "b", "c"] },
  });
}

describe("reorderWorkspaces", () => {
  it("shows the drop before the host answers and keeps it once saved", async () => {
    const sidebar = oneHostSidebar();
    const saved = sidebar.drop(["h:c", "h:a", "h:b"]);
    expect(sidebar.shown()).toEqual(["h:c", "h:a", "h:b"]);
    expect(sidebar.saves.map(({ write }) => [write.projectId, write.workspaceOrder])).toEqual([
      ["h-project", ["c", "a", "b"]],
    ]);

    sidebar.saves[0].accept();
    await saved;
    expect(sidebar.shown()).toEqual(["h:c", "h:a", "h:b"]);
    expect(sidebar.failures).toEqual([]);
    expect(sidebar.refreshedHosts).toEqual([]);
  });

  it("goes back, refreshes the host and reports when the save fails", async () => {
    const sidebar = oneHostSidebar();
    const saved = sidebar.drop(["h:c", "h:a", "h:b"]);
    sidebar.saves[0].refuse("disk full");
    await saved;
    expect(sidebar.hostOrders.get("h")).toEqual(["a", "b", "c"]);
    expect(sidebar.deviceOrder).toEqual(["h:a", "h:b", "h:c"]);
    expect(sidebar.failures).toEqual([new Error("disk full")]);
    expect(sidebar.refreshedHosts).toEqual(["h"]);
  });

  it("goes back to a device order the host never stored", async () => {
    const sidebar = new FakeSidebar({
      workspaceKeys: ["h:b", "h:a"],
      deviceOrder: ["h:a", "h:b"],
      hostOrders: { h: undefined },
    });
    const saved = sidebar.drop(["h:b", "h:a"]);
    expect(sidebar.shown()).toEqual(["h:b", "h:a"]);
    sidebar.setDeviceOrder(VIEW_KEY, ["h:new", ...sidebar.deviceOrder]);
    sidebar.saves[0].refuse("disk full");
    await saved;
    expect(sidebar.hostOrders.get("h")).toBeUndefined();
    expect(sidebar.deviceOrder).toEqual(["h:new", "h:a", "h:b"]);
  });

  it("keeps a newer drag when an older save fails", async () => {
    const sidebar = oneHostSidebar();
    const older = sidebar.drop(["h:c", "h:a", "h:b"]);
    const newer = sidebar.drop(["h:b", "h:c", "h:a"]);
    sidebar.saves[0].refuse("disk full");
    await older;
    expect(sidebar.hostOrders.get("h")).toEqual(["b", "c", "a"]);
    expect(sidebar.deviceOrder).toEqual(["h:b", "h:c", "h:a"]);
    sidebar.saves[1].accept();
    await newer;
    expect(sidebar.shown()).toEqual(["h:b", "h:c", "h:a"]);
  });

  it("goes back to the order before the first drag when two saves in a row fail", async () => {
    const sidebar = oneHostSidebar();
    const older = sidebar.drop(["h:c", "h:a", "h:b"]);
    const newer = sidebar.drop(["h:b", "h:c", "h:a"]);
    sidebar.saves[0].refuse("disk full");
    await older;
    sidebar.saves[1].refuse("disk full");
    await newer;
    expect(sidebar.hostOrders.get("h")).toEqual(["a", "b", "c"]);
    expect(sidebar.deviceOrder).toEqual(["h:a", "h:b", "h:c"]);
  });

  it("goes back to the order before the first drag when the newer save fails first", async () => {
    const sidebar = oneHostSidebar();
    const older = sidebar.drop(["h:c", "h:a", "h:b"]);
    const newer = sidebar.drop(["h:a", "h:b", "h:c"]);
    sidebar.saves[1].refuse("disk full");
    await newer;
    expect(sidebar.shown()).toEqual(["h:c", "h:a", "h:b"]);
    sidebar.saves[0].refuse("disk full");
    await older;
    expect(sidebar.hostOrders.get("h")).toEqual(["a", "b", "c"]);
    expect(sidebar.deviceOrder).toEqual(["h:a", "h:b", "h:c"]);
  });

  it("goes back to the saved drag when only the newer save fails", async () => {
    const sidebar = oneHostSidebar();
    const older = sidebar.drop(["h:c", "h:a", "h:b"]);
    const newer = sidebar.drop(["h:b", "h:c", "h:a"]);
    sidebar.saves[0].accept();
    await older;
    sidebar.saves[1].refuse("disk full");
    await newer;
    expect(sidebar.hostOrders.get("h")).toEqual(["c", "a", "b"]);
    expect(sidebar.deviceOrder).toEqual(["h:c", "h:a", "h:b"]);
  });

  it("takes back two failed drags on one host and keeps them on the other", async () => {
    const sidebar = new FakeSidebar({
      workspaceKeys: ["one:c", "one:b", "one:a", "two:z", "two:y", "two:x"],
      deviceOrder: ["one:a", "two:x", "one:b", "two:y", "one:c", "two:z"],
      hostOrders: { one: ["a", "b", "c"], two: ["x", "y", "z"] },
    });
    const older = sidebar.drop(["one:b", "two:y", "one:a", "two:x", "one:c", "two:z"]);
    const newer = sidebar.drop(["one:c", "two:z", "one:b", "two:y", "one:a", "two:x"]);
    const [olderOne, olderTwo, newerOne, newerTwo] = sidebar.saves;
    olderOne.refuse("disk full");
    olderTwo.accept();
    await older;
    newerOne.refuse("disk full");
    newerTwo.accept();
    await newer;
    expect(sidebar.hostOrders.get("one")).toEqual(["a", "b", "c"]);
    expect(sidebar.hostOrders.get("two")).toEqual(["z", "y", "x"]);
    expect(sidebar.deviceOrder).toEqual(["one:a", "two:z", "one:b", "two:y", "one:c", "two:x"]);
  });

  it("takes back only the host that failed", async () => {
    const sidebar = new FakeSidebar({
      workspaceKeys: ["one:b", "one:a", "two:y", "two:x"],
      deviceOrder: ["one:a", "two:x", "one:b", "two:y"],
      hostOrders: { one: ["a", "b"], two: ["x", "y"] },
    });
    const saved = sidebar.drop(["one:b", "two:y", "one:a", "two:x"]);
    const [one, two] = sidebar.saves;
    one.accept();
    two.refuse("disk full");
    await saved;
    expect(sidebar.hostOrders.get("one")).toEqual(["b", "a"]);
    expect(sidebar.hostOrders.get("two")).toEqual(["x", "y"]);
    expect(sidebar.deviceOrder).toEqual(["one:b", "two:x", "one:a", "two:y"]);
    expect(sidebar.refreshedHosts).toEqual(["two"]);
    expect(sidebar.failures).toHaveLength(1);
  });
});
