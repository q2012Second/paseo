/**
 * @vitest-environment jsdom
 */
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultHostAppearance } from "@/hosts/appearance";
import { pluginRegistry } from "@/plugins/registry";
import type { InstalledPlugin } from "@/plugins/types";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { seedSessionWorkspaces } from "@/test/seed-session";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { HostProfile } from "@/types/host-connection";
import {
  SidebarModelProvider,
  useSidebarDisplayModel,
  useSidebarListModel,
  useSidebarModel,
} from "./sidebar-model";

function Provider({ children, active = true }: { children: ReactNode; active?: boolean }) {
  return <SidebarModelProvider active={active}>{children}</SidebarModelProvider>;
}

const SERVER_ID = "srv-model-test";

function makeWorkspace(overrides: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor {
  return {
    id: "ws-1",
    projectId: "prj-1",
    projectDisplayName: "Project 1",
    projectRootPath: "/repo/prj-1",
    workspaceDirectory: "/repo/prj-1/ws-1",
    projectKind: "git",
    workspaceKind: "worktree",
    name: "ws-1",
    status: "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
    createdAt: null,
    lastUserMessageAt: null,
    ...overrides,
  };
}

function setHostProfiles(hosts: HostProfile[]): void {
  (
    getHostRuntimeStore() as unknown as {
      setHostsAndSync: (hosts: HostProfile[]) => void;
    }
  ).setHostsAndSync(hosts);
}

function setInstalledPlugins(plugins: InstalledPlugin[]) {
  vi.spyOn(pluginRegistry, "getSnapshot").mockReturnValue(plugins);
  vi.spyOn(pluginRegistry, "subscribe").mockImplementation(() => () => {});
}

function rowFilterPlugin(hide: (workspaceId: string) => boolean): InstalledPlugin {
  const workspaceRowFilters: InstalledPlugin["workspaceRowFilters"] = [
    { id: "hide", hide: ({ workspace }) => hide(workspace.id) },
  ];
  return {
    id: "row-filter",
    serverId: SERVER_ID,
    workspaceRowFilters,
  } as unknown as InstalledPlugin;
}

function seedWorkspaces(...workspaces: WorkspaceDescriptor[]) {
  const now = "2026-12-10T00:00:00.000Z";
  setHostProfiles([
    {
      serverId: SERVER_ID,
      label: "Model Test Host",
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [],
      preferredConnectionId: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  useSessionStore.getState().initializeSession(SERVER_ID, null as unknown as DaemonClient);
  seedSessionWorkspaces(
    SERVER_ID,
    new Map(workspaces.map((workspace) => [workspace.id, workspace])),
  );
  useSessionStore.getState().setHasHydratedWorkspaces(SERVER_ID, true);
  useSessionStore.getState().setHasWorkspaceDirectorySnapshot(SERVER_ID, true);
}

function seedTwoProjects() {
  const now = "2026-12-10T00:00:00.000Z";
  setHostProfiles([
    {
      serverId: SERVER_ID,
      label: "Model Test Host",
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [],
      preferredConnectionId: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  useSessionStore.getState().initializeSession(SERVER_ID, null as unknown as DaemonClient);
  seedSessionWorkspaces(
    SERVER_ID,
    new Map([
      ["ws-1", makeWorkspace({ id: "ws-1", projectId: "prj-1", projectDisplayName: "Project 1" })],
      ["ws-2", makeWorkspace({ id: "ws-2", projectId: "prj-2", projectDisplayName: "Project 2" })],
    ]),
  );
  useSessionStore.getState().setHasHydratedWorkspaces(SERVER_ID, true);
  useSessionStore.getState().setHasWorkspaceDirectorySnapshot(SERVER_ID, true);
}

describe("sidebar model", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => {
      useSidebarViewStore.getState().setGroupMode("project");
      setHostProfiles([]);
      useSessionStore.getState().clearSession(SERVER_ID);
    });
  });

  // Every sidebar surface reads this model, so a new value re-renders the whole sidebar.
  it("keeps the model while a render changes none of its inputs", () => {
    const { result, rerender } = renderHook(() => useSidebarModel(), { wrapper: Provider });
    const previous = result.current;

    rerender();

    expect(result.current).toBe(previous);
  });

  it("isolates shortcut, display, and structural list models from workspace status updates in project mode", () => {
    act(() => {
      seedTwoProjects();
    });

    let shortcutRenders = 0;
    let displayRenders = 0;
    let listRenders = 0;

    const { result } = renderHook(
      () => {
        const shortcut = useSidebarModel();
        const display = useSidebarDisplayModel();
        const list = useSidebarListModel();
        shortcutRenders += 1;
        displayRenders += 1;
        listRenders += 1;
        return { shortcut, display, list };
      },
      { wrapper: Provider },
    );

    const initialShortcut = result.current.shortcut;
    const initialDisplay = result.current.display;
    const initialList = result.current.list;
    expect(initialList.projects.map((p) => p.viewKey)).toHaveLength(2);
    const changedListener = vi.fn();
    const unchangedListener = vi.fn();
    const unsubChanged = initialList.entriesStore.subscribeKeys(
      [`${SERVER_ID}:ws-2`],
      changedListener,
    );
    const unsubUnchanged = initialList.entriesStore.subscribeKeys(
      [`${SERVER_ID}:ws-1`],
      unchangedListener,
    );

    shortcutRenders = 0;
    displayRenders = 0;
    listRenders = 0;

    act(() => {
      seedSessionWorkspaces(
        SERVER_ID,
        new Map([
          [
            "ws-1",
            makeWorkspace({ id: "ws-1", projectId: "prj-1", projectDisplayName: "Project 1" }),
          ],
          [
            "ws-2",
            makeWorkspace({
              id: "ws-2",
              projectId: "prj-2",
              projectDisplayName: "Project 2",
              status: "running",
            }),
          ],
        ]),
      );
    });

    expect(result.current.shortcut).toBe(initialShortcut);
    expect(result.current.display).toBe(initialDisplay);
    expect(result.current.list).toBe(initialList);
    expect(shortcutRenders).toBe(0);
    expect(displayRenders).toBe(0);
    expect(listRenders).toBe(0);
    expect(changedListener).toHaveBeenCalledTimes(1);
    expect(unchangedListener).toHaveBeenCalledTimes(0);

    unsubChanged();
    unsubUnchanged();
  });

  it("delivers matching workspaceGroups and workspaceEntriesByKey together in status mode", () => {
    act(() => {
      useSidebarViewStore.getState().setGroupMode("status");
      seedTwoProjects();
    });

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });
    expect(result.current.workspaceGroups.length).toBeGreaterThan(0);
    for (const group of result.current.workspaceGroups) {
      for (const row of group.rows) {
        expect(result.current.workspaceEntriesByKey.get(row.workspaceKey)).toBe(row);
      }
    }

    act(() => {
      seedSessionWorkspaces(
        SERVER_ID,
        new Map([
          [
            "ws-1",
            makeWorkspace({
              id: "ws-1",
              projectId: "prj-1",
              projectDisplayName: "Project 1",
              pinnedAt: "2026-12-10T10:00:00.000Z",
            }),
          ],
          [
            "ws-2",
            makeWorkspace({
              id: "ws-2",
              projectId: "prj-2",
              projectDisplayName: "Project 2",
              status: "running",
            }),
          ],
          [
            "ws-3",
            makeWorkspace({
              id: "ws-3",
              projectId: "prj-2",
              projectDisplayName: "Project 2",
              status: "done",
            }),
          ],
        ]),
      );
    });

    const keysFromGroups: string[] = [];
    for (const group of result.current.workspaceGroups) {
      for (const row of group.rows) {
        keysFromGroups.push(row.workspaceKey);
        expect(result.current.workspaceEntriesByKey.get(row.workspaceKey)).toBe(row);
      }
    }
    expect(keysFromGroups).toContain(`${SERVER_ID}:ws-3`);
    for (const chat of result.current.pinnedGroups.pinnedChats) {
      expect(result.current.workspaceEntriesByKey.get(chat.workspaceKey)).toBeDefined();
    }
  });

  it("does not wake on workspace or pin updates while inactive (closed mobile sidebar)", () => {
    act(() => {
      seedTwoProjects();
    });

    let listRenders = 0;
    renderHook(
      () => {
        listRenders += 1;
        return useSidebarListModel();
      },
      {
        wrapper: ({ children }) => <Provider active={false}>{children}</Provider>,
      },
    );

    listRenders = 0;

    act(() => {
      seedSessionWorkspaces(
        SERVER_ID,
        new Map([
          [
            "ws-1",
            makeWorkspace({
              id: "ws-1",
              projectId: "prj-1",
              projectDisplayName: "Project 1",
              pinnedAt: "2026-12-10T10:00:00.000Z",
            }),
          ],
          [
            "ws-2",
            makeWorkspace({
              id: "ws-2",
              projectId: "prj-2",
              projectDisplayName: "Project 2",
              status: "running",
            }),
          ],
        ]),
      );
    });

    expect(listRenders).toBe(0);
  });
});

const hideWs2 = rowFilterPlugin((workspaceId) => workspaceId === "ws-2");

function seedProjectWithThreeWorkspaces() {
  seedWorkspaces(
    makeWorkspace({ id: "ws-1", name: "ws-1" }),
    makeWorkspace({ id: "ws-2", name: "ws-2" }),
    makeWorkspace({ id: "ws-3", name: "ws-3" }),
  );
}

function workspaceKeys(placements: readonly { workspaceKey: string }[]): string[] {
  return placements.map((placement) => placement.workspaceKey);
}

function hasProjectId(project: SidebarProjectEntry, projectId: string): boolean {
  return project.hosts.some((host) => host.projectId === projectId);
}

describe("sidebar model plugin row filters", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => {
      useSidebarViewStore.getState().setGroupMode("project");
      useSidebarViewStore.setState({ showBackground: false });
      setHostProfiles([]);
      useSessionStore.getState().clearSession(SERVER_ID);
    });
  });

  it("drops hidden rows from the project's workspaces, the entries map and the shortcut numbers", () => {
    act(() => {
      useSidebarViewStore.getState().setGroupMode("status");
      seedProjectWithThreeWorkspaces();
    });
    const { result: before } = renderHook(() => useSidebarListModel(), { wrapper: Provider });
    const shortcutKeysBefore = [...before.current.shortcutModel.shortcutIndexByWorkspaceKey.keys()];
    expect(shortcutKeysBefore).toContain(`${SERVER_ID}:ws-2`);

    setInstalledPlugins([hideWs2]);
    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    const rows = workspaceKeys(result.current.projects[0]?.workspaces ?? []);
    expect(rows).toHaveLength(2);
    expect(rows).not.toContain(`${SERVER_ID}:ws-2`);
    expect(result.current.workspaceEntriesByKey.has(`${SERVER_ID}:ws-2`)).toBe(false);
    expect(result.current.workspaceEntriesByKey.has(`${SERVER_ID}:ws-1`)).toBe(true);
    expect([...result.current.shortcutModel.shortcutIndexByWorkspaceKey.keys()]).toEqual(
      shortcutKeysBefore.filter((key) => key !== `${SERVER_ID}:ws-2`),
    );
  });

  it("drops hidden workspaces that belong to no project", () => {
    act(() => {
      seedWorkspaces(
        makeWorkspace({ id: "ws-1", projectId: null as never }),
        makeWorkspace({ id: "ws-2", projectId: null as never }),
      );
    });
    const { result: before } = renderHook(() => useSidebarListModel(), { wrapper: Provider });
    const unownedBefore = workspaceKeys(before.current.unownedWorkspaces);
    expect(unownedBefore).toContain(`${SERVER_ID}:ws-2`);

    setInstalledPlugins([hideWs2]);
    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(workspaceKeys(result.current.unownedWorkspaces)).toEqual(
      unownedBefore.filter((key) => key !== `${SERVER_ID}:ws-2`),
    );
  });

  it("keeps a project's header when every one of its rows is hidden", () => {
    act(() => {
      seedTwoProjects();
    });
    setInstalledPlugins([hideWs2]);

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.projects).toHaveLength(2);
    const emptied = result.current.projects.find((project) => hasProjectId(project, "prj-2"));
    expect(emptied?.workspaces).toEqual([]);
  });

  it("keeps every project object when no filter is installed", () => {
    act(() => {
      seedProjectWithThreeWorkspaces();
    });
    setInstalledPlugins([]);

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.projects).toHaveLength(result.current.allProjects.length);
    expect(result.current.projects[0]).toBe(result.current.allProjects[0]);
  });

  it("returns the unfiltered project array when background is shown and no plugin is installed", () => {
    act(() => {
      useSidebarViewStore.getState().toggleBackground();
      seedProjectWithThreeWorkspaces();
    });
    setInstalledPlugins([]);

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.projects).toBe(result.current.allProjects);
  });

  it("skips a hidden row when it numbers the shortcuts in project mode", () => {
    act(() => {
      seedProjectWithThreeWorkspaces();
    });
    setInstalledPlugins([hideWs2]);

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    const numbers = result.current.shortcutModel.shortcutIndexByWorkspaceKey;
    expect(numbers.has(`${SERVER_ID}:ws-2`)).toBe(false);
    expect(numbers.size).toBe(2);
    expect([...numbers.values()].sort()).toEqual([1, 2]);
  });

  it("takes a pinned workspace out of the pinned group when the filter hides it", () => {
    act(() => {
      seedWorkspaces(
        makeWorkspace({ id: "ws-1", name: "ws-1" }),
        makeWorkspace({ id: "ws-2", name: "ws-2", pinnedAt: "2026-12-10T10:00:00.000Z" }),
      );
    });
    setInstalledPlugins([]);
    const { result: before } = renderHook(() => useSidebarListModel(), { wrapper: Provider });
    expect(workspaceKeys(before.current.pinnedGroups.pinnedChats)).toEqual([`${SERVER_ID}:ws-2`]);

    setInstalledPlugins([hideWs2]);
    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.pinnedGroups.pinnedChats).toEqual([]);
  });

  it("does not report a filtered-empty sidebar when the plugin hid every unowned row", () => {
    act(() => {
      seedWorkspaces(makeWorkspace({ id: "ws-2", projectId: null as never }));
    });
    setInstalledPlugins([]);
    const { result: before } = renderHook(() => useSidebarListModel(), { wrapper: Provider });
    expect(before.current.hasProjectsBeforeFilter).toBe(true);

    setInstalledPlugins([hideWs2]);
    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.unownedWorkspaces).toEqual([]);
    expect(result.current.hasProjectsBeforeFilter).toBe(false);
  });

  it("keeps every project object when a filter hides nothing", () => {
    act(() => {
      seedProjectWithThreeWorkspaces();
    });
    setInstalledPlugins([rowFilterPlugin(() => false)]);

    const { result } = renderHook(() => useSidebarListModel(), { wrapper: Provider });

    expect(result.current.projects[0]).toBe(result.current.allProjects[0]);
  });
});
