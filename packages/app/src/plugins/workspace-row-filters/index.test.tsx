/**
 * @vitest-environment jsdom
 */
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultHostAppearance } from "@/hosts/appearance";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { seedSessionWorkspaces } from "@/test/seed-session";
import type { HostProfile } from "@/types/host-connection";
import { pluginRegistry } from "../registry";
import type { InstalledPlugin } from "../types";
import { usePluginHiddenWorkspaceKeys } from "./index";

const SERVER_ID = "srv-row-filter-test";

function makeWorkspace(id: string, overrides: Partial<WorkspaceDescriptor> = {}) {
  return {
    id,
    projectId: "prj-1",
    projectDisplayName: "Project 1",
    projectRootPath: "/repo/prj-1",
    workspaceDirectory: `/repo/prj-1/${id}`,
    projectKind: "git",
    workspaceKind: "worktree",
    name: id,
    status: "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
    createdAt: null,
    lastUserMessageAt: null,
    ...overrides,
  } as WorkspaceDescriptor;
}

function setHostProfiles(hosts: HostProfile[]): void {
  (
    getHostRuntimeStore() as unknown as { setHostsAndSync: (hosts: HostProfile[]) => void }
  ).setHostsAndSync(hosts);
}

function seedWorkspaces(...ids: string[]): void {
  const now = "2026-12-10T00:00:00.000Z";
  setHostProfiles([
    {
      serverId: SERVER_ID,
      label: "Row Filter Host",
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [],
      preferredConnectionId: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  useSessionStore.getState().initializeSession(SERVER_ID, null as unknown as DaemonClient);
  seedSessionWorkspaces(SERVER_ID, new Map(ids.map((id) => [id, makeWorkspace(id)])));
}

function setInstalledPlugins(plugins: InstalledPlugin[]) {
  vi.spyOn(pluginRegistry, "getSnapshot").mockReturnValue(plugins);
  vi.spyOn(pluginRegistry, "subscribe").mockImplementation(() => () => {});
}

function filterPlugin(hide: (workspaceId: string) => boolean): InstalledPlugin {
  const workspaceRowFilters: InstalledPlugin["workspaceRowFilters"] = [
    { id: "hide", hide: ({ workspace }) => hide(workspace.id) },
  ];
  return {
    id: "row-filter",
    serverId: SERVER_ID,
    workspaceRowFilters,
  } as unknown as InstalledPlugin;
}

afterEach(() => {
  vi.restoreAllMocks();
  act(() => {
    setHostProfiles([]);
    useSessionStore.getState().clearSession(SERVER_ID);
  });
});

describe("usePluginHiddenWorkspaceKeys", () => {
  it("returns one stable empty set while no filter is installed", () => {
    act(() => seedWorkspaces("ws-1"));
    setInstalledPlugins([]);

    const { result, rerender } = renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: true }));
    const first = result.current;
    rerender();
    act(() => seedWorkspaces("ws-1", "ws-2"));

    expect(first.size).toBe(0);
    expect(result.current).toBe(first);
  });

  it("hides the filtered workspace and keeps the same set while the result is unchanged", () => {
    act(() => seedWorkspaces("ws-1", "ws-2"));
    setInstalledPlugins([filterPlugin((workspaceId) => workspaceId === "ws-2")]);

    const { result } = renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: true }));
    const first = result.current;
    expect([...first]).toEqual([`${SERVER_ID}:ws-2`]);

    act(() => seedWorkspaces("ws-1", "ws-2", "ws-3"));

    expect(result.current).toBe(first);
  });

  it("returns a new set when a store update changes the filter result", () => {
    let hiddenId = "ws-2";
    act(() => seedWorkspaces("ws-1", "ws-2"));
    setInstalledPlugins([filterPlugin((workspaceId) => workspaceId === hiddenId)]);

    const { result } = renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: true }));
    const first = result.current;
    expect([...first]).toEqual([`${SERVER_ID}:ws-2`]);

    hiddenId = "ws-1";
    act(() => seedWorkspaces("ws-1", "ws-2", "ws-3"));

    expect(result.current).not.toBe(first);
    expect([...result.current]).toEqual([`${SERVER_ID}:ws-1`]);
  });

  it("does not subscribe to the session store while no filter is installed", () => {
    act(() => seedWorkspaces("ws-1"));
    setInstalledPlugins([]);
    const subscribe = vi.spyOn(useSessionStore, "subscribe");

    renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: true }));
    act(() => seedWorkspaces("ws-1", "ws-2"));

    expect(subscribe).not.toHaveBeenCalled();
  });

  it("subscribes to the session store once while a filter is installed", () => {
    act(() => seedWorkspaces("ws-1"));
    setInstalledPlugins([filterPlugin(() => false)]);
    const subscribe = vi.spyOn(useSessionStore, "subscribe");

    renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: true }));
    act(() => seedWorkspaces("ws-1", "ws-2"));

    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it("does not subscribe while disabled and keeps the last computed set", () => {
    act(() => seedWorkspaces("ws-1", "ws-2"));
    setInstalledPlugins([filterPlugin((workspaceId) => workspaceId === "ws-2")]);
    const subscribe = vi.spyOn(useSessionStore, "subscribe");

    const disabled = renderHook(() => usePluginHiddenWorkspaceKeys({ enabled: false }));
    act(() => seedWorkspaces("ws-1", "ws-2", "ws-3"));

    expect(subscribe).not.toHaveBeenCalled();
    expect(disabled.result.current.size).toBe(0);

    const enabled = renderHook(({ on }) => usePluginHiddenWorkspaceKeys({ enabled: on }), {
      initialProps: { on: true },
    });
    const computed = enabled.result.current;
    expect([...computed]).toEqual([`${SERVER_ID}:ws-2`]);
    enabled.rerender({ on: false });

    expect(enabled.result.current).toBe(computed);
  });
});
