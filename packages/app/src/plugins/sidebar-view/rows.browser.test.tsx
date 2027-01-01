import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type {
  PluginClientContext,
  PluginProjectHeaderItemProps,
  PluginSidebarViewProps,
  ProjectRef,
} from "@getpaseo/plugin/client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PortalProvider } from "@gorhom/portal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, {
  act,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { router } from "expo-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { LeftSidebar } from "@/components/left-sidebar";
import { SidebarModelProvider } from "@/components/sidebar/workspaces";
import { SidebarCalloutProvider } from "@/contexts/sidebar-callout-context";
import { ToastProvider } from "@/contexts/toast-context";
import { CoreActionsProvider } from "@/core-actions";
import { queryClient as appQueryClient } from "@/data/query-client";
import { DragProvider } from "@/dnd";
import { firePointer } from "@/dnd/testing";
import { AddHostProvider } from "@/hosts/add-host";
import { defaultHostAppearance } from "@/hosts/appearance";
import { i18n } from "@/i18n/i18next";
import { dispatchTopOverlayKeyDown } from "@/keyboard";
import { MobilePanelsProvider } from "@/mobile-panels/provider";
import { createMemoryRouteLocationStore, RouteLocationProvider } from "@/navigation/route-location";
import { getHostRuntimeStore, type HostRuntimeSnapshot } from "@/runtime/host-runtime";
import { ShellLayoutProvider } from "@/shell-layout/provider";
import type { ShellIntent } from "@/shell-layout/types";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { useSidebarSelectionStore } from "@/sidebar-selection";
import { registerBeforeNavigateToWorkspaceListener } from "@/stores/navigation-active-workspace-store";
import { usePanelStore } from "@/stores/panel-store";
import { useSessionStore, type Agent, type WorkspaceDescriptor } from "@/stores/session-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { seedRuntimeWorkspaces } from "@/test/seed-session";
import type { HostProfile } from "@/types/host-connection";
import { WindowChromeProvider } from "@/utils/desktop-window";
import { useWorkspaceLabels } from "@/workspace-labels";
import { undoLatestWorkspaceArchive } from "@/workspace/archive-undo";
import { entityRefs } from "../client-state/refs";
import { pluginExecutionApprovals } from "../execution-approval";
import { pluginRegistry } from "../registry";
import { defaultSidebarViewSelectionStore } from "./selection";

const routeStore = createMemoryRouteLocationStore("/");

type PluginKit = typeof import("@getpaseo/plugin/client/ui");
type SidebarViewComponent = ComponentType<PluginSidebarViewProps>;

const SERVER_ID = "srv-view-rows";
const PLUGIN_ID = "view-rows-plugin";
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const NOOP = () => undefined;
const PLUGIN_META = <Text testID="plugin-meta">urgent</Text>;
const FILL = { flex: 1, height: 800 } as const;
const APP_ROW = { flexDirection: "row", height: 800 } as const;
const ICON = {
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  mimeType: "image/png",
};

const DESKTOP_INTENT: ShellIntent = {
  chromeEnabled: true,
  focusMode: false,
  leadingWantedDocked: true,
  trailingWantedOpen: false,
  activeOverlay: "none",
  leadingPreferredWidth: 320,
  trailingPreferredWidth: 320,
  trailingMinWidth: 240,
  centerMinWidth: 360,
  hasTopLeftWindowControls: false,
  floatingHeaderEligible: false,
};
const COMPACT_INTENT: ShellIntent = {
  ...DESKTOP_INTENT,
  leadingWantedDocked: false,
  activeOverlay: "leading",
};

const keyOf = (id: string) => `${SERVER_ID}:${id}`;
const workspaceRef = (id: string) => entityRefs.workspace(SERVER_ID, id);
const agentRef = (id: string) => entityRefs.agent(SERVER_ID, id);
const projectRef = (id: string) => entityRefs.project(SERVER_ID, id);
const rowId = (id: string) => `sidebar-workspace-row-${keyOf(id)}`;

function makeWorkspace(
  overrides: Partial<WorkspaceDescriptor> & { id: string },
): WorkspaceDescriptor {
  const projectId = overrides.projectId === undefined ? "alpha" : overrides.projectId;
  return {
    createdAt: null,
    lastUserMessageAt: null,
    projectId,
    projectDisplayName: projectId,
    projectRootPath: `/repo/${projectId}`,
    workspaceDirectory: `/repo/${projectId}/${overrides.id}`,
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: overrides.id,
    status: "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
    ...overrides,
  };
}

function makeAgent(id: string, parentAgentId: string | null): Agent {
  const createdAt = new Date(Date.UTC(2026, 0, 1));
  return {
    serverId: SERVER_ID,
    id,
    provider: "codex",
    status: "idle",
    turn: { phase: "idle", cancellationRequestId: null },
    createdAt,
    updatedAt: createdAt,
    lastUserMessageAt: null,
    lastActivityAt: createdAt,
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    },
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    title: id,
    cwd: "/repo/alpha",
    workspaceId: "chat",
    model: null,
    parentAgentId,
    labels: {},
  };
}

function createHostClient() {
  const requests = {
    clearWorkspaceAttention: vi.fn(async (_workspaceId: string) => undefined),
    markWorkspaceUnread: vi.fn(async (_workspaceId: string) => undefined),
    archiveWorkspace: vi.fn(async (workspaceId: string) => ({
      requestId: "archive",
      workspaceId,
      archivedAt: "2026-12-10T00:00:00.000Z",
      error: null,
    })),
    undoWorkspaceArchive: vi.fn(async (_workspaceId: string) => undefined),
  };
  const client = new DaemonClient({
    url: "ws://127.0.0.1:1",
    clientId: "sidebar-view-rows-test",
    reconnect: { enabled: false },
  });
  Object.assign(client, {
    ...requests,
    observeEvents: () => ({
      ready: Promise.resolve({ subscriptionId: "events" }),
      subscribe: () => () => undefined,
      release: async () => undefined,
    }),
    requestProjectIcon: async () => ({ icon: ICON }),
    listLabels: async () => ({ labels: [] }),
  });
  return { client, requests };
}

let kit: PluginKit;
let host: ReturnType<typeof createHostClient>;

interface TestPlugin {
  views: Record<string, SidebarViewComponent>;
  headerItem?: ComponentType<PluginProjectHeaderItemProps>;
}

async function seedHost(workspaces: WorkspaceDescriptor[], plugin: TestPlugin) {
  host = createHostClient();
  const { client } = host;
  const runtime = getHostRuntimeStore() as unknown as {
    setHostsAndSync: (hosts: HostProfile[]) => void;
    markHostRegistryLoaded: () => void;
    controllers: Map<
      string,
      {
        stop: () => Promise<void>;
        updateSnapshot: (patch: Partial<HostRuntimeSnapshot>) => void;
      }
    >;
  };
  runtime.setHostsAndSync([
    {
      serverId: SERVER_ID,
      label: "Local",
      appearance: defaultHostAppearance(),
      lifecycle: {},
      connections: [],
      preferredConnectionId: null,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    },
  ]);
  runtime.markHostRegistryLoaded();
  const controller = runtime.controllers.get(SERVER_ID);
  if (!controller) throw new Error("The test host has no controller");
  await controller.stop();
  controller.updateSnapshot({ client, connectionStatus: "online" });

  const session = useSessionStore.getState();
  session.initializeSession(SERVER_ID, client, 1);
  session.updateSessionServerInfo(SERVER_ID, {
    serverId: SERVER_ID,
    hostname: "localhost",
    version: "0.23.2",
    features: {
      workspaceMultiplicity: true,
      projectRemove: true,
      projectlessWorkspaces: true,
      workspaceArchiveUndo: true,
      workspaceMarkUnread: true,
      workspacePinning: true,
      workspaceLabels: true,
    },
  });
  seedRuntimeWorkspaces(SERVER_ID, new Map(workspaces.map((item) => [item.id, item])));
  session.setHasHydratedWorkspaces(SERVER_ID, true);
  session.setHasWorkspaceDirectorySnapshot(SERVER_ID, true);

  vi.stubGlobal(
    "registerTestPlugin",
    (context: PluginClientContext, require: (name: string) => unknown) => {
      kit = require("@getpaseo/plugin/client/ui") as PluginKit;
      for (const [id, Component] of Object.entries(plugin.views)) {
        context.addSidebarView({ id, title: id, Component });
      }
      if (plugin.headerItem) {
        context.addProjectHeaderItem({ id: "item", title: "Item", Component: plugin.headerItem });
      }
      return () => undefined;
    },
  );
  pluginExecutionApprovals.setDecision(SERVER_ID, PLUGIN_ID, "approved");
  pluginRegistry.installCatalog(
    SERVER_ID,
    [
      {
        id: PLUGIN_ID,
        requirements: { paseo: ">=0.8.0" },
        clientBundleHash: "rows-view",
        clientBundle: `(function(require) {
          return { default: (client) => globalThis.registerTestPlugin(client, require) };
        })`,
      },
    ],
    { client, audio: { play: async () => 0 } },
  );
  pluginRegistry.setCatalogStatus(SERVER_ID, "ready");
}

async function showView(id: string) {
  await act(async () => {
    await defaultSidebarViewSelectionStore.setSelection(
      id === "default" ? id : `${PLUGIN_ID}/${id}`,
    );
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <GestureHandlerRootView style={FILL}>
      <SafeAreaInsetsContext.Provider value={ZERO_INSETS}>
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <CoreActionsProvider>
              <RouteLocationProvider store={routeStore}>
                <ToastProvider>{children}</ToastProvider>
              </RouteLocationProvider>
            </CoreActionsProvider>
          </I18nextProvider>
        </QueryClientProvider>
      </SafeAreaInsetsContext.Provider>
    </GestureHandlerRootView>
  );
}

function LayoutProviders({ intent, children }: { intent: ShellIntent; children: ReactNode }) {
  return (
    <ViewportProvider>
      <WindowChromeProvider>
        <ShellLayoutProvider intent={intent}>
          <MobilePanelsProvider>
            <DragProvider>{children}</DragProvider>
          </MobilePanelsProvider>
        </ShellLayoutProvider>
      </WindowChromeProvider>
    </ViewportProvider>
  );
}

function Sidebar({ intent }: { intent: ShellIntent }) {
  return (
    <AddHostProvider>
      <SidebarCalloutProvider>
        <PortalProvider>
          <LayoutProviders intent={intent}>
            <View style={APP_ROW}>
              <SidebarModelProvider active keyboardNavigationActive={false}>
                <LeftSidebar active />
              </SidebarModelProvider>
            </View>
          </LayoutProviders>
        </PortalProvider>
      </SidebarCalloutProvider>
    </AddHostProvider>
  );
}

/** Mounts the real sidebar on a host with `workspaces`, showing the plugin's `rows` view. */
async function mountSidebar(options: {
  workspaces: WorkspaceDescriptor[];
  view: SidebarViewComponent;
  otherView?: SidebarViewComponent;
  headerItem?: TestPlugin["headerItem"];
  shown?: "rows" | "default";
  compact?: boolean;
}) {
  const { workspaces, view, otherView, headerItem, shown = "rows", compact = false } = options;
  await page.viewport(compact ? 390 : 1280, 800);
  await act(() =>
    seedHost(workspaces, {
      views: { rows: view, ...(otherView ? { other: otherView } : {}) },
      headerItem,
    }),
  );
  if (compact) act(() => void usePanelStore.getState().showMobileAgentList());
  await showView(shown);
  container = document.createElement("div");
  container.style.cssText = `position:relative;width:${compact ? 390 : 320}px;height:800px`;
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <AppProviders>
        <Sidebar intent={compact ? COMPACT_INTENT : DESKTOP_INTENT} />
      </AppProviders>,
    );
  });
}

const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${CSS.escape(testID)}"]`);

async function waitFor(testID: string): Promise<HTMLElement> {
  await expect.poll(() => find(testID), { message: testID }).not.toBeNull();
  const element = find(testID);
  if (!element) throw new Error(`${testID} went away`);
  return element;
}

const waitForGone = (testID: string) =>
  expect.poll(() => find(testID), { message: `${testID} stays` }).toBeNull();

function openMenuItems(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-workspace-menu-"]'),
    (item) => `${item.dataset.testid} ${item.textContent}`,
  );
}

async function openContextMenu(testID: string) {
  await userEvent.click(await waitFor(testID), { button: "right" });
}

async function closeMenu() {
  await userEvent.keyboard("{Escape}");
  await expect.poll(openMenuItems).toEqual([]);
}

async function readMenus(workspaceId: string) {
  await openContextMenu(rowId(workspaceId));
  await waitFor(`sidebar-workspace-menu-archive-${keyOf(workspaceId)}`);
  const context = openMenuItems();
  await closeMenu();
  await userEvent.hover(await waitFor(rowId(workspaceId)));
  await userEvent.click(await waitFor(`sidebar-workspace-kebab-${keyOf(workspaceId)}`));
  await waitFor(`sidebar-workspace-menu-archive-${keyOf(workspaceId)}`);
  const dropdown = openMenuItems();
  await closeMenu();
  return { context, dropdown };
}

async function pressMenuItem(workspaceId: string, item: string) {
  await openContextMenu(rowId(workspaceId));
  await userEvent.click(await waitFor(`sidebar-workspace-menu-${item}-${keyOf(workspaceId)}`));
}

/**
 * Drags with the mouse in two moves, so that the list can measure in between. Returns the release.
 */
async function holdDown(element: HTMLElement, distance: number): Promise<() => Promise<void>> {
  const { left, top, height } = element.getBoundingClientRect();
  const fire = (target: EventTarget, type: string, moved: number) =>
    firePointer(target, type, left + 60, top + height / 2 + moved, 1);
  await act(async () => void fire(element, "pointerdown", 0));
  for (const moved of [distance / 2, distance]) {
    await act(async () => {
      fire(window, "pointermove", moved);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  return () => act(async () => void fire(window, "pointerup", distance));
}

async function dragDown(element: HTMLElement, distance: number) {
  const release = await holdDown(element, distance);
  await release();
}

/** One mouse event of a press. The browser makes a click of its own only for a real press. */
async function mouse(target: EventTarget, type: string, movedY = 0) {
  const at = { bubbles: true, button: 0, buttons: 1, clientX: 60, clientY: 20 + movedY };
  await act(async () => void target.dispatchEvent(new MouseEvent(type, at)));
}

/** Releases the mouse on the element that it was pressed on. The click comes in the same task. */
async function releaseOn(element: HTMLElement) {
  await act(async () => {
    for (const type of ["mouseup", "click"]) {
      element.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    }
  });
}

/** A Ctrl+click gives no press-in, which would also make a row accept clicks again. */
async function ctrlClick(element: HTMLElement) {
  const click = new MouseEvent("click", { bubbles: true, button: 0, ctrlKey: true });
  await act(async () => void element.dispatchEvent(click));
}

async function pause(ms: number) {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** Counts how often a workspace opens, until the test ends. */
function watchOpenings(onOpen: () => void = NOOP) {
  vi.spyOn(router, "navigate").mockImplementation(() => undefined);
  const opened = vi.fn(onOpen);
  onTestFinished(registerBeforeNavigateToWorkspaceListener(opened));
  return opened;
}

/** Opens the workspace `chat` and returns a way to switch between its chats `main` and `nested`. */
function openChatWorkspace(): (agentId: "main" | "nested") => void {
  const layout = useWorkspaceLayoutStore.getState();
  const workspaceKey = keyOf("chat");
  act(() => {
    getHostRuntimeStore().acceptAgentSnapshot(SERVER_ID, makeAgent("main", null));
    getHostRuntimeStore().acceptAgentSnapshot(SERVER_ID, makeAgent("nested", "main"));
    routeStore.setPathname(`/h/${SERVER_ID}/workspace/chat`);
  });
  return (agentId) =>
    act(() => {
      const target = { kind: "agent", agentId } as const;
      const tabId = layout.openTab({ workspaceKey, target, intent: "reveal" });
      if (!tabId) throw new Error(`No tab opened for ${agentId}`);
      layout.focusTab(workspaceKey, tabId);
    });
}

const isMarkedOpen = (testID: string) => find(testID)?.getAttribute("aria-selected");

function rowsView(...ids: string[]): SidebarViewComponent {
  const refs = ids.map(workspaceRef);
  return function RowsView() {
    return (
      <ScrollView testID="view-scroll">
        <kit.SidebarRowOrder workspaces={refs} />
        {refs.map((ref) => (
          <kit.SidebarWorkspaceRow key={ref.id} workspace={ref} />
        ))}
      </ScrollView>
    );
  };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  while (undoLatestWorkspaceArchive()) {
    // An open undo window belongs to the test that archived.
  }
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  pluginRegistry.removeHost(SERVER_ID);
  appQueryClient.clear();
  act(() => {
    routeStore.setPathname("/");
    useSidebarSelectionStore.getState().exit();
    (
      getHostRuntimeStore() as unknown as { setHostsAndSync: (hosts: HostProfile[]) => void }
    ).setHostsAndSync([]);
    useSessionStore.setState({ sessions: {} });
    useWorkspaceLabels.setState({ hosts: {} });
    useSidebarOrderStore.setState({ projectOrder: [] });
    useSidebarCollapsedSectionsStore.setState({ collapsedProjectKeys: new Set() });
    useSidebarViewStore.setState({
      projectFilters: [],
      labelFilter: { labels: [] },
      showBackground: false,
    });
  });
  await defaultSidebarViewSelectionStore.setSelection("default");
  await AsyncStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SidebarWorkspaceRow", () => {
  it("has the menu of the row in the Workspaces list, on the kebab and on a right-click", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one", branch: "feature" })],
      view: rowsView("one"),
      shown: "default",
    });
    const list = await readMenus("one");
    expect(list.context.length).toBeGreaterThan(5);

    await showView("rows");
    await waitFor("plugin-sidebar-view");

    expect(await readMenus("one")).toEqual(list);
  });

  it("archives, and the undo in the sidebar brings the workspace back", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" }), makeWorkspace({ id: "two" })],
      view: rowsView("one", "two"),
    });

    await pressMenuItem("one", "archive");

    const toast = await waitFor("workspace-archived-toast");
    expect(host.requests.archiveWorkspace.mock.calls.map(([id]) => id)).toEqual(["one"]);
    expect(find("plugin-sidebar-view")?.contains(toast)).toBe(true);
    await waitForGone(rowId("one"));

    await userEvent.click(await waitFor("workspace-archived-toast-undo"));

    await waitFor(rowId("one"));
    expect(host.requests.undoWorkspaceArchive.mock.calls.map(([id]) => id)).toEqual(["one"]);
  });

  it("marks a workspace that waits for a look as read, and a seen one as unread", async () => {
    await mountSidebar({
      workspaces: [
        makeWorkspace({ id: "waiting", status: "attention" }),
        makeWorkspace({ id: "seen", status: "done" }),
      ],
      view: rowsView("waiting", "seen"),
    });

    await openContextMenu(rowId("waiting"));
    const markRead = await waitFor(`sidebar-workspace-menu-mark-as-read-${keyOf("waiting")}`);
    expect(find(`sidebar-workspace-menu-mark-as-unread-${keyOf("waiting")}`)).toBeNull();
    await userEvent.click(markRead);
    await expect
      .poll(() => host.requests.clearWorkspaceAttention.mock.calls)
      .toEqual([["waiting"]]);

    await openContextMenu(rowId("seen"));
    const markUnread = await waitFor(`sidebar-workspace-menu-mark-as-unread-${keyOf("seen")}`);
    expect(find(`sidebar-workspace-menu-mark-as-read-${keyOf("seen")}`)).toBeNull();
    await userEvent.click(markUnread);
    await expect.poll(() => host.requests.markWorkspaceUnread.mock.calls).toEqual([["seen"]]);
  });

  it("shows the plugin's meta and menu items on its own row only", async () => {
    const onSelect = vi.fn();
    const menuItems = [{ id: "tag", label: "Tag it", icon: "Tag", onSelect }];
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: () => (
        <kit.SidebarWorkspaceRow
          workspace={workspaceRef("one")}
          meta={PLUGIN_META}
          menuItems={menuItems}
        />
      ),
    });

    const row = await waitFor(rowId("one"));
    expect(row.contains(await waitFor("plugin-meta"))).toBe(true);
    await openContextMenu(rowId("one"));
    const item = await waitFor(`sidebar-workspace-menu-item-tag-${keyOf("one")}`);
    expect(openMenuItems()[0]).toContain("Tag it");
    await userEvent.click(item);
    expect(onSelect).toHaveBeenCalledTimes(1);

    await showView("default");
    await openContextMenu(rowId("one"));
    await waitFor(`sidebar-workspace-menu-archive-${keyOf("one")}`);
    expect(find(`sidebar-workspace-menu-item-tag-${keyOf("one")}`)).toBeNull();
    expect(find("plugin-meta")).toBeNull();
  });

  it("offers a press to the plugin's drag handlers, but not while selecting or renaming", async () => {
    const onStart = vi.fn(() => false);
    const { panHandlers } = PanResponder.create({ onStartShouldSetPanResponderCapture: onStart });
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: () => (
        <kit.SidebarWorkspaceRow workspace={workspaceRef("one")} dragHandlers={panHandlers} />
      ),
    });
    const press = async (testID: string) => {
      const element = await waitFor(testID);
      act(() => {
        for (const type of ["mousedown", "mouseup"]) {
          element.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons: 1 }));
        }
      });
    };

    await press(rowId("one"));
    expect(onStart).toHaveBeenCalledTimes(1);

    act(() => useSidebarSelectionStore.getState().enter(keyOf("one")));
    await press(rowId("one"));
    expect(onStart).toHaveBeenCalledTimes(1);
    act(() => useSidebarSelectionStore.getState().exit());
    await pressMenuItem("one", "rename");
    const input = await waitFor(`sidebar-workspace-rename-input-${keyOf("one")}`);
    onStart.mockClear();
    await press(input.dataset.testid ?? "");
    expect(onStart).not.toHaveBeenCalled();
  });

  it("opens on the release with drag handlers, and on the press without them", async () => {
    const opened = watchOpenings();
    const { panHandlers } = PanResponder.create({});
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "draggable" }), makeWorkspace({ id: "plain" })],
      view: () => (
        <>
          <kit.SidebarWorkspaceRow
            workspace={workspaceRef("draggable")}
            dragHandlers={panHandlers}
          />
          <kit.SidebarWorkspaceRow workspace={workspaceRef("plain")} />
        </>
      ),
    });
    const countsOfPress = async (id: string) => {
      const row = await waitFor(rowId(id));
      opened.mockClear();
      await mouse(row, "mousedown");
      const onPressDown = opened.mock.calls.length;
      await releaseOn(row);
      return [onPressDown, opened.mock.calls.length];
    };

    expect(await countsOfPress("plain")).toEqual([1, 1]);
    expect(await countsOfPress("draggable")).toEqual([0, 1]);
  });

  describe("drag with the handlers of the plugin", () => {
    async function startDrag() {
      const input = document.createElement("input");
      // The message input of a chat takes the focus once the chat is drawn.
      const focusInput = () => input.focus();
      const opened = watchOpenings(() => void setTimeout(focusInput, 0));
      const onMove = vi.fn(() => true);
      const { panHandlers } = PanResponder.create({ onMoveShouldSetPanResponderCapture: onMove });
      await mountSidebar({
        workspaces: [makeWorkspace({ id: "one" })],
        view: () => (
          <kit.SidebarWorkspaceRow workspace={workspaceRef("one")} dragHandlers={panHandlers} />
        ),
      });
      container?.append(input);
      const row = await waitFor(rowId("one"));
      // A press of a real mouse focuses the row.
      act(() => row.focus());
      await mouse(row, "mousedown");
      // The hand pauses, so an opened chat would have the focus by now.
      await pause(50);
      await mouse(row, "mousemove", 40);
      return { row, opened, onMove };
    }

    it("gets the first move after the press, and opens no chat", async () => {
      const { opened, onMove } = await startDrag();

      expect(onMove).toHaveBeenCalledTimes(1);
      await mouse(document.body, "mouseup", 40);
      expect(opened).not.toHaveBeenCalled();
    });

    it("opens no chat when it ends on its own row, and the next click does", async () => {
      const { row, opened } = await startDrag();

      await releaseOn(row);
      expect(opened).not.toHaveBeenCalled();

      await userEvent.click(row);
      expect(opened).toHaveBeenCalledTimes(1);
    });

    it("lets a Ctrl+click open the row after it ended outside the row", async () => {
      const { row, opened } = await startDrag();
      await mouse(document.body, "mouseup", 40);
      await pause(0);

      await ctrlClick(row);
      expect(opened).toHaveBeenCalledTimes(1);
    });
  });

  it("is marked for a further chat only when it stands for the chats of its workspace", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "chat" })],
      view: () => <kit.SidebarWorkspaceRow workspace={workspaceRef("chat")} standsForChats />,
      otherView: rowsView("chat"),
    });

    openChatWorkspace()("nested");
    await expect.poll(() => isMarkedOpen(rowId("chat"))).toBe("true");

    await showView("other");
    await waitFor("view-scroll");
    expect(isMarkedOpen(rowId("chat"))).toBe("false");
  });

  it("draws nothing for a workspace, chat or project that Paseo does not know", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: () => (
        <View testID="unknown-refs">
          <kit.SidebarWorkspaceRow workspace={workspaceRef("gone")} />
          <kit.SidebarAgentRow workspace={workspaceRef("one")} agent={agentRef("gone")} />
          <kit.SidebarProjectHeader
            project={projectRef("gone")}
            collapsed={false}
            onToggle={NOOP}
          />
        </View>
      ),
    });

    expect((await waitFor("unknown-refs")).childElementCount).toBe(0);
  });

  it.each([
    ["project", () => void useSidebarViewStore.setState({ projectFilters: ["alpha"] })],
    [
      "label",
      () => {
        useWorkspaceLabels.getState().setHost({
          serverId: SERVER_ID,
          labels: [{ name: "shown", color: "blue" }],
          status: "online",
          error: null,
        });
        useSidebarViewStore.setState({ labelFilter: { labels: ["shown"] } });
      },
    ],
    ["background", () => void useSidebarViewStore.setState({ showBackground: false })],
  ])("draws a row and a header that the %s filter of the list hides", async (kind, filter) => {
    await mountSidebar({
      workspaces: [
        makeWorkspace({ id: "shown", labels: ["shown"] }),
        makeWorkspace({ id: "hidden", projectId: "beta", background: kind === "background" }),
      ],
      view: () => (
        <>
          <kit.SidebarProjectHeader
            project={projectRef("beta")}
            collapsed={false}
            onToggle={NOOP}
          />
          <kit.SidebarWorkspaceRow workspace={workspaceRef("hidden")} />
        </>
      ),
      shown: "default",
    });
    act(filter);
    await waitFor(rowId("shown"));
    await waitForGone(rowId("hidden"));
    if (kind === "project") expect(find("sidebar-project-row-beta")).toBeNull();

    await showView("rows");

    await waitFor(rowId("hidden"));
    const header = await waitFor("sidebar-project-row-beta");
    await expect.poll(() => header.innerHTML).toContain(ICON.data);
    expect(find("sidebar-project-new-worktree-beta")).not.toBeNull();
    await openContextMenu("sidebar-project-row-beta");
    await waitFor("sidebar-project-menu-open-settings-beta");
  });
});

describe("SidebarAgentRow", () => {
  it("marks the open chat's own row and not the row of its workspace", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "chat" })],
      view: () => (
        <>
          <kit.SidebarWorkspaceRow workspace={workspaceRef("chat")} />
          <kit.SidebarAgentRow
            workspace={workspaceRef("chat")}
            agent={agentRef("nested")}
            depth={1}
          />
        </>
      ),
    });
    const open = openChatWorkspace();
    const selected = () => [rowId("chat"), "sidebar-chat-row-nested"].map(isMarkedOpen);

    open("nested");
    await expect.poll(selected).toEqual(["false", "true"]);

    open("main");
    await expect.poll(selected).toEqual(["true", "false"]);
  });
});

describe("SidebarProjectHeader", () => {
  function headerView(
    props: Partial<ComponentProps<PluginKit["SidebarProjectHeader"]>>,
  ): SidebarViewComponent {
    return () => (
      <kit.SidebarProjectHeader
        project={projectRef("alpha")}
        collapsed={false}
        onToggle={NOOP}
        {...props}
      />
    );
  }

  it("folds with the arrow, runs the plugin's name press, and has the project's menu", async () => {
    const onToggle = vi.fn();
    const onPress = vi.fn();
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: headerView({
        onToggle,
        namePress: { label: "Open the board", onPress },
        accessory: <Text testID="plugin-accessory">2</Text>,
      }),
    });

    const header = await waitFor("sidebar-project-row-alpha");
    expect(header.contains(await waitFor("plugin-accessory"))).toBe(true);
    expect(header.getAttribute("aria-label")).toBe("Open the board");
    act(() => header.click());
    expect([onPress.mock.calls.length, onToggle.mock.calls.length]).toEqual([1, 0]);

    act(() => find("sidebar-project-fold-alpha")?.click());
    expect([onPress.mock.calls.length, onToggle.mock.calls.length]).toEqual([1, 1]);

    await openContextMenu("sidebar-project-row-alpha");
    await waitFor("sidebar-project-menu-open-settings-alpha");
    await waitFor("sidebar-project-menu-remove-alpha");
  });

  it("gives the name press to a project header item that claims it", async () => {
    const onPress = vi.fn();
    const claim = vi.fn();
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: headerView({ namePress: { label: "Open the board", onPress } }),
      headerItem: function ClaimingItem({ claimNamePress }) {
        useEffect(() => {
          claimNamePress({ label: "Open the overview", onPress: claim });
          return () => claimNamePress(null);
        }, [claimNamePress]);
        return null;
      },
    });
    const header = await waitFor("sidebar-project-row-alpha");
    await expect.poll(() => header.getAttribute("aria-label")).toBe("Open the overview");

    act(() => header.click());

    expect([claim.mock.calls.length, onPress.mock.calls.length]).toEqual([1, 0]);
  });

  it("starts a workspace in the project, or in none", async () => {
    const navigate = vi.spyOn(router, "navigate").mockImplementation(() => undefined);
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" }), makeWorkspace({ id: "loose", projectId: null })],
      view: () => (
        <>
          {[projectRef("alpha"), null].map((project) => (
            <kit.SidebarProjectHeader
              key={project?.id ?? "none"}
              project={project}
              collapsed={false}
              onToggle={NOOP}
            />
          ))}
        </>
      ),
    });

    // The create button takes a press only while its header is hovered.
    await userEvent.hover(await waitFor("sidebar-project-row-alpha"));
    await userEvent.click(await waitFor("sidebar-project-new-worktree-alpha"));
    expect(navigate).toHaveBeenLastCalledWith(expect.stringContaining("projectId=alpha"));

    await userEvent.hover(await waitFor("sidebar-no-project-group-header"));
    await userEvent.click(await waitFor("sidebar-no-project-new-workspace"));
    expect(navigate).toHaveBeenLastCalledWith(expect.stringContaining("noProject"));
  });

  it("closes a compact sidebar after a name press and after the create button", async () => {
    vi.spyOn(router, "navigate").mockImplementation(() => undefined);
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" })],
      view: headerView({ namePress: { label: "Open the board", onPress: NOOP } }),
      compact: true,
    });

    for (const testID of ["sidebar-project-row-alpha", "sidebar-project-new-worktree-alpha"]) {
      act(() => void usePanelStore.getState().showMobileAgentList());
      const target = await waitFor(testID);
      act(() => target.click());
      expect(usePanelStore.getState().mobilePanel.target, testID).toBe("agent");
    }
  });
});

describe("SidebarProjectList", () => {
  it("saves the order of a header drag, and nothing for a drag that starts on a chat", async () => {
    const reordered: { ids: string[]; saved: string[] }[] = [];
    const projects = ["alpha", "gamma", "delta"].map(projectRef);
    const renderProject = (project: ProjectRef) => (
      <View>
        <kit.SidebarProjectHeader project={project} collapsed={false} onToggle={NOOP} />
        <kit.SidebarWorkspaceRow workspace={workspaceRef(`in-${project.id}`)} />
      </View>
    );
    const listProps: ComponentProps<PluginKit["SidebarProjectList"]> = {
      projects,
      renderProject,
      onReorder(next) {
        const saved = useSidebarOrderStore.getState().projectOrder;
        reordered.push({ ids: next.map((project) => project.id), saved });
      },
    };
    await mountSidebar({
      workspaces: ["alpha", "beta", "gamma", "delta"].map((projectId) =>
        makeWorkspace({ id: `in-${projectId}`, projectId }),
      ),
      view: () => <kit.SidebarProjectList {...listProps} />,
    });
    const order = ["alpha", "beta", "gamma", "delta"];
    act(() => void useSidebarOrderStore.setState({ projectOrder: order }));
    const first = await waitFor("sidebar-project-row-alpha");
    const second = await waitFor("sidebar-project-row-gamma");
    const distance = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    expect(distance).toBeGreaterThan(30);

    await dragDown(await waitFor(rowId("in-alpha")), distance);
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(order);
    expect(reordered).toEqual([]);

    await dragDown(await waitFor("sidebar-project-row-alpha"), distance);
    // The view does not list beta, so beta keeps its place.
    const saved = ["gamma", "beta", "alpha", "delta"];
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(saved);
    expect(reordered).toEqual([{ ids: ["gamma", "alpha", "delta"], saved }]);
  });

  it("shows only the header under the pointer, without the contexts of the plugin", async () => {
    const PluginContext = createContext<string | null>(null);
    function PluginNote() {
      const note = useContext(PluginContext);
      if (!note) throw new Error("The plugin's note has no provider");
      return <Text testID="plugin-note">{note}</Text>;
    }
    const listProps: ComponentProps<PluginKit["SidebarProjectList"]> = {
      projects: ["alpha", "beta"].map(projectRef),
      renderProject: (project) => (
        <View>
          <kit.SidebarProjectHeader project={project} collapsed={false} onToggle={NOOP} />
          <PluginNote />
        </View>
      ),
    };
    await mountSidebar({
      workspaces: ["alpha", "beta"].map((id) => makeWorkspace({ id: `in-${id}`, projectId: id })),
      view: () => (
        <PluginContext.Provider value="kept">
          <kit.SidebarProjectList {...listProps} />
        </PluginContext.Provider>
      ),
    });
    const release = await holdDown(await waitFor("sidebar-project-row-alpha"), 10);
    const preview = await waitFor("dnd-overlay-preview");
    const inPreview = (testID: string) => preview.querySelector(`[data-testid="${testID}"]`);

    expect(inPreview("sidebar-project-row-alpha")).not.toBeNull();
    expect(inPreview("plugin-note")).toBeNull();
    await release();
    await waitForGone("dnd-overlay-preview");
    expect(document.querySelectorAll('[data-testid="plugin-note"]')).toHaveLength(2);
  });

  it("scrolls the view while a project is held at its edge", async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `project-${index}`);
    const listProps: ComponentProps<PluginKit["SidebarProjectList"]> = {
      projects: ids.map(projectRef),
      renderProject: (project) => (
        <kit.SidebarProjectHeader project={project} collapsed onToggle={NOOP} />
      ),
    };
    await mountSidebar({
      workspaces: ids.map((id) => makeWorkspace({ id: `in-${id}`, projectId: id })),
      view: () => (
        <kit.ScrollView testID="view-scroll">
          <kit.SidebarProjectList {...listProps} />
        </kit.ScrollView>
      ),
    });
    const scroll = await waitFor("view-scroll");
    expect(scroll.scrollTop).toBe(0);
    const header = await waitFor("sidebar-project-row-project-0");
    const bottom = scroll.getBoundingClientRect().bottom;
    const release = await holdDown(header, bottom - header.getBoundingClientRect().bottom);

    await expect.poll(() => scroll.scrollTop).toBeGreaterThan(40);
    await release();
  });

  it.each(["accessory", "header item"])("lets a button keep its keys: %s", async (place) => {
    const pressed = vi.fn();
    const tool = <Pressable accessibilityRole="button" onPress={pressed} testID="tool" />;
    function ToolItem({ project }: PluginProjectHeaderItemProps) {
      return project.id === "alpha" ? tool : null;
    }
    const listProps: ComponentProps<PluginKit["SidebarProjectList"]> = {
      projects: ["alpha", "beta"].map(projectRef),
      renderProject: (project) => (
        <kit.SidebarProjectHeader
          project={project}
          collapsed
          onToggle={NOOP}
          accessory={place === "accessory" && project.id === "alpha" ? tool : undefined}
        />
      ),
    };
    await mountSidebar({
      workspaces: ["alpha", "beta"].map((id) => makeWorkspace({ id: `in-${id}`, projectId: id })),
      view: () => <kit.SidebarProjectList {...listProps} />,
      headerItem: place === "header item" ? ToolItem : undefined,
    });
    (await waitFor("tool")).focus();
    await userEvent.keyboard(" ");
    expect(pressed).toHaveBeenCalledOnce();

    // These keys would move a lifted project.
    await userEvent.keyboard("{ArrowDown} ");
    expect(useSidebarOrderStore.getState().projectOrder).toEqual(["alpha", "beta"]);
  });
});

describe("select mode in a plugin view", () => {
  const selected = () => {
    const state = useSidebarSelectionStore.getState();
    return state.active ? [...state.selectedKeys].map((key) => key.split(":")[1]) : null;
  };

  it("selects a range in the order of the view, and ends on Escape and on a view change", async () => {
    const ids = ["a", "b", "c", "d"];
    await mountSidebar({
      workspaces: ids.map((id) => makeWorkspace({ id })),
      view: rowsView("c", "a", "d", "b"),
      otherView: rowsView("a"),
    });

    await pressMenuItem("c", "select");
    await userEvent.click(await waitFor(rowId("d")), { modifiers: ["Shift"] });
    expect(selected()?.sort()).toEqual(["a", "c", "d"]);
    expect((await waitFor("workspace-selection-count")).textContent).toBe("3 selected");
    expect(find("plugin-sidebar-view")?.contains(find("workspace-selection-toast"))).toBe(true);

    act(() => {
      dispatchTopOverlayKeyDown({
        key: "Escape",
        code: "Escape",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        repeat: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      });
    });
    expect(selected()).toBeNull();

    await userEvent.click(await waitFor(rowId("a")), { modifiers: ["Shift"] });
    expect(selected()).toEqual(["a"]);
    await showView("other");
    await expect.poll(selected).toBeNull();
  });

  it("ends after a view change that came during an archive, once the archive is over", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "a" }), makeWorkspace({ id: "b" })],
      view: rowsView("a"),
      otherView: rowsView("b"),
    });
    const { setArchiving } = useSidebarSelectionStore.getState();
    await userEvent.click(await waitFor(rowId("a")), { modifiers: ["Shift"] });
    act(() => setArchiving(true));

    await showView("other");
    await waitFor(rowId("b"));
    expect(selected()).toEqual(["a"]);

    // The user cancels the archive.
    act(() => setArchiving(false));
    expect(selected()).toBeNull();
  });

  it("lets the last row scroll clear of the select bar", async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `w${index}`);
    await mountSidebar({
      workspaces: ids.map((id) => makeWorkspace({ id })),
      view: rowsView(...ids),
    });
    await userEvent.click(await waitFor(rowId("w0")), { modifiers: ["Shift"] });
    const bar = await waitFor("workspace-selection-toast");
    const scroll = await waitFor("view-scroll");

    await expect
      .poll(() => {
        scroll.scrollTop = scroll.scrollHeight;
        const last = find(rowId("w39"))?.getBoundingClientRect().bottom ?? Infinity;
        return last <= bar.getBoundingClientRect().top;
      })
      .toBe(true);
  });
});

describe("toasts in a plugin view", () => {
  it("keeps a row's toast in the sidebar through a view change, and the plugin's own in the app", async () => {
    await mountSidebar({
      workspaces: [makeWorkspace({ id: "one" }), makeWorkspace({ id: "two" })],
      view: function ToastView() {
        const toast = kit.useToast();
        const showToast = useCallback(() => toast.error("From the plugin"), [toast]);
        return (
          <>
            <kit.SidebarWorkspaceRow workspace={workspaceRef("one")} />
            <Pressable testID="plugin-toast" onPress={showToast}>
              <Text>toast</Text>
            </Pressable>
          </>
        );
      },
      otherView: rowsView("two"),
    });
    await pressMenuItem("one", "archive");
    await waitFor("workspace-archived-toast");

    // Two hosts: the plugin's toast stands in the app's and leaves the undo alone.
    await userEvent.click(await waitFor("plugin-toast"));
    const pluginToast = await waitFor("app-toast");
    expect(pluginToast.textContent).toContain("From the plugin");
    expect(find("plugin-sidebar-view")?.contains(pluginToast)).toBe(false);
    expect(find("workspace-archived-toast")).not.toBeNull();

    await showView("other");
    await waitFor(rowId("two"));
    const toast = await waitFor("workspace-archived-toast");
    expect(find("plugin-sidebar-view")?.contains(toast)).toBe(true);
    await userEvent.click(await waitFor("workspace-archived-toast-undo"));
    await expect.poll(() => host.requests.undoWorkspaceArchive.mock.calls).toEqual([["one"]]);
  });
});
