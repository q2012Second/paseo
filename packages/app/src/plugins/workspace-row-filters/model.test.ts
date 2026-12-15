import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasWorkspaceRowFilters,
  hiddenWorkspaceKeys,
  type WorkspaceRowFilterPlugin,
} from "./model";

function workspace(hostId: string, id: string): PluginWorkspaceSnapshot {
  return { hostId, id } as unknown as PluginWorkspaceSnapshot;
}

function agent(hostId: string, workspaceId: string, id: string, background = false) {
  return { hostId, workspaceId, id, background } as unknown as PluginAgentSnapshot;
}

function plugin(
  id: string,
  serverId: string,
  hide: (input: {
    workspace: PluginWorkspaceSnapshot;
    agents: readonly PluginAgentSnapshot[];
  }) => boolean,
): WorkspaceRowFilterPlugin {
  return { id, serverId, workspaceRowFilters: [{ id: `${id}-filter`, hide }] };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hiddenWorkspaceKeys", () => {
  it("evaluates a filter only on workspaces of its own plugin's host", () => {
    const hide = vi.fn(() => true);
    const keys = hiddenWorkspaceKeys([plugin("rows", "host-a", hide)], {
      workspaces: [workspace("host-a", "ws-1"), workspace("host-b", "ws-1")],
      agents: [],
    });

    expect([...keys]).toEqual(["host-a:ws-1"]);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("hands each filter the workspace's agents on its host, background ones included", () => {
    const seen: string[][] = [];
    const record = ({ agents }: { agents: readonly PluginAgentSnapshot[] }) => {
      seen.push(agents.map((entry) => entry.id));
      return false;
    };
    hiddenWorkspaceKeys([plugin("rows", "host-a", record)], {
      workspaces: [workspace("host-a", "ws-1"), workspace("host-a", "ws-2")],
      agents: [
        agent("host-a", "ws-1", "main"),
        agent("host-a", "ws-1", "helper", true),
        agent("host-a", "ws-2", "other"),
        agent("host-b", "ws-1", "foreign"),
      ],
    });

    expect(seen).toEqual([["main", "helper"], ["other"]]);
  });

  it("hides a workspace when any installed filter hides it", () => {
    const keys = hiddenWorkspaceKeys(
      [
        plugin("one", "host-a", ({ workspace: { id } }) => id === "ws-1"),
        plugin("two", "host-a", ({ workspace: { id } }) => id === "ws-2"),
      ],
      {
        workspaces: [
          workspace("host-a", "ws-1"),
          workspace("host-a", "ws-2"),
          workspace("host-a", "ws-3"),
        ],
        agents: [],
      },
    );

    expect([...keys].sort()).toEqual(["host-a:ws-1", "host-a:ws-2"]);
  });

  it("shows the row and warns once per filter when hide throws", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const throwing = plugin("broken", "host-a", () => {
      throw new Error("boom");
    });
    const snapshot = {
      workspaces: [workspace("host-a", "ws-1"), workspace("host-a", "ws-2")],
      agents: [],
    };

    expect(hiddenWorkspaceKeys([throwing], snapshot).size).toBe(0);
    expect(hiddenWorkspaceKeys([throwing], snapshot).size).toBe(0);

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("keeps evaluating later filters after one throws", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const keys = hiddenWorkspaceKeys(
      [
        plugin("broken", "host-a", () => {
          throw new Error("boom");
        }),
        plugin("works", "host-a", () => true),
      ],
      { workspaces: [workspace("host-a", "ws-1")], agents: [] },
    );

    expect([...keys]).toEqual(["host-a:ws-1"]);
  });

  it("does no work when no filter is installed", () => {
    const plugins: WorkspaceRowFilterPlugin[] = [
      { id: "plain", serverId: "host-a", workspaceRowFilters: [] },
    ];

    expect(hasWorkspaceRowFilters(plugins)).toBe(false);
    expect(
      hiddenWorkspaceKeys(plugins, { workspaces: [workspace("host-a", "ws-1")], agents: [] }).size,
    ).toBe(0);
  });
});
