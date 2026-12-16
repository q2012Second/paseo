import React, { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PortalProvider } from "@gorhom/portal";
import { I18nextProvider } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { page } from "vitest/browser";
import { createPaseoApi } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PluginProjectHeaderItemProps } from "@getpaseo/plugin/client";
import type { SidebarStatusIndicatorProps } from "@getpaseo/plugin/client/ui";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import { CoreActionsProvider } from "@/core-actions";
import { SidebarModelProvider, useSidebarListModel } from "@/components/sidebar/sidebar-model";
import { SidebarWorkspaceList } from "@/components/sidebar-workspace-list";
import { ToastProvider } from "@/contexts/toast-context";
import { defaultHostAppearance } from "@/hosts/appearance";
import { i18n } from "@/i18n/i18next";
import { pluginRegistry } from "@/plugins/registry";
import { SidebarStatusIndicator } from "@/plugins/project-header-items/kit";
import type { InstalledPlugin } from "@/plugins/types";
import { getHostRuntimeStore, type HostRuntimeController } from "@/runtime/host-runtime";
import { CompactViewportContext } from "@/shell-layout/viewport-context";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { seedRuntimeWorkspaces } from "@/test/seed-session";
import type { HostProfile } from "@/types/host-connection";
import { WindowChromeProvider } from "@/utils/desktop-window";
import type { DaemonClient as DaemonClientType } from "@getpaseo/client/internal/daemon-client";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => vi.stubGlobal("React", React));

const SERVER_ID = "srv-header-items";
const OTHER_SERVER_ID = "srv-elsewhere";
const PROJECT_ID = "prj-header";
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const GESTURE_ROOT_STYLE = { flex: 1, height: "100%" as const };
const COMPACT_CONTAINER_STYLE = { width: 390, height: 700 };
const POINTER_CONTAINER_STYLE = { width: 320, height: 700 };

function makeHost(serverId: string): HostProfile {
  const now = "2026-12-10T00:00:00.000Z";
  return {
    serverId,
    label: "Local",
    appearance: defaultHostAppearance(),
    lifecycle: {},
    connections: [],
    preferredConnectionId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeWorkspace(projectKind: "git" | "non_git"): WorkspaceDescriptor {
  return {
    createdAt: null,
    lastUserMessageAt: null,
    id: "ws-main",
    projectId: PROJECT_ID,
    projectDisplayName: "header",
    projectRootPath: "/repo/header",
    workspaceDirectory: "/repo/header",
    projectKind,
    workspaceKind: "local_checkout",
    name: "main",
    status: "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    scripts: [],
  };
}

function seedSidebarSession(options: { projectKind: "git" | "non_git"; multiplicity: boolean }) {
  const fakeClient = {
    getLastServerInfoMessage: () => null,
    isConnected: true,
    on: () => () => {},
    subscribeRawMessages: () => () => {},
    observeEvents: () => ({ subscribe: () => () => {}, release: async () => {} }),
    listLabels: async () => ({ labels: [] }),
    listProjects: async () => ({ projects: [] }),
    listWorkspaces: async () => ({ workspaces: [] }),
  } as unknown as DaemonClientType;
  const runtime = getHostRuntimeStore() as unknown as {
    setHostsAndSync: (hosts: HostProfile[]) => void;
    controllers: Map<string, HostRuntimeController>;
  };
  act(() => {
    runtime.setHostsAndSync([makeHost(SERVER_ID)]);
    const controller = runtime.controllers.get(SERVER_ID) as unknown as {
      updateSnapshot: (patch: Record<string, unknown>) => void;
    };
    controller?.updateSnapshot({ connectionStatus: "online", client: fakeClient });
    useSessionStore.getState().initializeSession(SERVER_ID, fakeClient, 1);
    useSessionStore.getState().updateSessionServerInfo(SERVER_ID, {
      serverId: SERVER_ID,
      hostname: "localhost",
      version: "0.20.3",
      features: { workspaceMultiplicity: options.multiplicity, projectRemove: true },
    });
    const workspace = makeWorkspace(options.projectKind);
    seedRuntimeWorkspaces(SERVER_ID, new Map([[workspace.id, workspace]]));
    useSessionStore.getState().setHasHydratedWorkspaces(SERVER_ID, true);
    useSidebarOrderStore.setState({ projectOrder: [PROJECT_ID] });
    useSidebarViewStore.setState({
      groupMode: "project",
      hostFilters: [SERVER_ID],
      projectFilters: [],
    });
    useSidebarCollapsedSectionsStore.setState({
      collapsedPinned: false,
      collapsedWorkspaces: false,
      collapsedProjectKeys: new Set(),
      collapsedWorkspaceGroupKeys: new Set(),
    });
  });
}

function makePlugin(
  id: string,
  serverId: string,
  projectHeaderItems: InstalledPlugin["projectHeaderItems"],
): InstalledPlugin {
  return {
    lifetime: new AbortController(),
    locale: "en",
    i18n: new PluginTranslationRuntime({ getLocale: () => "en", subscribe: () => () => {} }),
    id,
    serverId,
    clientBundle: "bundle",
    queryClient: new QueryClient(),
    paseo: createPaseoApi(
      new DaemonClient({
        url: "ws://127.0.0.1:1",
        clientId: `project-header-items-test-${id}`,
        reconnect: { enabled: false },
      }),
    ),
    invoke: async () => undefined,
    subscribe: () => {
      throw new Error("Subscriptions are not used here");
    },
    cleanup: () => undefined,
    settingsScreens: [],
    surfaces: [],
    sidebarViews: [],
    sidebarItems: { header: [], footer: [] },
    legacySidebarItems: [],
    workspaceRowBadgeItems: [],
    projectHeaderItems,
    workspaceRowFilters: [],
    filePanels: [],
    composerItems: [],
    composerPillItems: [],
    newWorkspaceItems: [],
    workspacePanels: [],
    actions: [],
    keybindings: [],
    commandCenterItems: [],
    clientSlashCommands: [],
    attachmentSources: [],
    themes: [],
    chatFooterItems: [],
    workspaceBanners: [],
    timelineTransformers: [],
    timelineRenderers: [],
    notificationOpenHandlers: [],
  };
}

let installedPlugins: InstalledPlugin[] = [];
const registryListeners = new Set<() => void>();

function setInstalledPlugins(plugins: InstalledPlugin[]) {
  installedPlugins = plugins;
  vi.spyOn(pluginRegistry, "getSnapshot").mockImplementation(() => installedPlugins);
  vi.spyOn(pluginRegistry, "subscribe").mockImplementation((listener) => {
    registryListeners.add(listener);
    return () => registryListeners.delete(listener);
  });
}

function replaceInstalledPlugins(plugins: InstalledPlugin[]) {
  installedPlugins = plugins;
  act(() => {
    for (const listener of registryListeners) listener();
  });
}

interface ClaimProbe {
  effectRuns: number;
  navigationSeen: Set<unknown>;
  claim: Mock<() => void>;
}

function makeProbe(): ClaimProbe {
  return { effectRuns: 0, navigationSeen: new Set(), claim: vi.fn<() => void>() };
}

/** Claims the name press once per real change of `claimNamePress` or `navigation`. */
function makeClaimingItem(probe: ClaimProbe, testID: string) {
  return function ClaimingItem({ claimNamePress, navigation }: PluginProjectHeaderItemProps) {
    probe.navigationSeen.add(navigation);
    useEffect(() => {
      probe.effectRuns += 1;
      claimNamePress({ label: "Open coordinator chat", onPress: probe.claim });
      return () => claimNamePress(null);
    }, [claimNamePress, navigation]);
    return (
      <View testID={testID}>
        <Text>claiming</Text>
      </View>
    );
  };
}

function makeMarkerItem(testID: string) {
  return function MarkerItem() {
    return <View testID={testID} />;
  };
}

function makeOwnPressItem(testID: string, onPress: () => void) {
  return function OwnPressItem() {
    return (
      <Pressable testID={testID} onPress={onPress}>
        <Text>own</Text>
      </Pressable>
    );
  };
}

function makeRenderCountingItem(probe: { renders: number }) {
  return function RenderCountingItem() {
    probe.renders += 1;
    return <View testID="counting-item" />;
  };
}

function makeStatusItem(testID: string, props: SidebarStatusIndicatorProps) {
  return function StatusItem() {
    return (
      <View testID={testID}>
        <SidebarStatusIndicator {...props} />
      </View>
    );
  };
}

function SidebarListHarness() {
  const model = useSidebarListModel();
  return (
    <SidebarWorkspaceList
      workspaceGroups={model.workspaceGroups}
      projectIconTargets={model.projectIconTargets}
      pinnedGroups={model.pinnedGroups}
      projects={model.projects}
      hasProjectsBeforeFilter={model.hasProjectsBeforeFilter}
      hasActiveProjectFilter={model.resolvedProjectFilters.length > 0}
      entriesStore={model.entriesStore}
      workspaceEntriesByKey={model.workspaceEntriesByKey}
      collapsedProjectKeys={model.collapsedProjectKeys}
      onToggleProjectCollapsed={model.toggleProjectCollapsed}
      shortcutIndexByWorkspaceKey={model.shortcutModel.shortcutIndexByWorkspaceKey}
      groupMode={model.groupMode}
    />
  );
}

function SidebarChromeProviders({ compact, children }: { compact: boolean; children: ReactNode }) {
  return (
    <SafeAreaInsetsContext.Provider value={ZERO_INSETS}>
      <ViewportProvider>
        <CompactViewportContext.Provider value={compact}>
          <WindowChromeProvider>
            <PortalProvider>
              <SidebarModelProvider active keyboardNavigationActive={false}>
                {children}
              </SidebarModelProvider>
            </PortalProvider>
          </WindowChromeProvider>
        </CompactViewportContext.Provider>
      </ViewportProvider>
    </SafeAreaInsetsContext.Provider>
  );
}

function Providers({
  compact,
  queryClient,
  children,
}: {
  compact: boolean;
  queryClient: QueryClient;
  children: ReactNode;
}) {
  return (
    <GestureHandlerRootView style={GESTURE_ROOT_STYLE}>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <CoreActionsProvider>
            <ToastProvider>
              <SidebarChromeProviders compact={compact}>{children}</SidebarChromeProviders>
            </ToastProvider>
          </CoreActionsProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

const mounted: Mounted[] = [];

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  act(() => {
    const runtime = getHostRuntimeStore() as unknown as {
      setHostsAndSync: (hosts: HostProfile[]) => void;
    };
    runtime.setHostsAndSync([]);
    useSessionStore.getState().clearSession(SERVER_ID);
    useSidebarOrderStore.setState({ projectOrder: [] });
    useSidebarViewStore.setState({ hostFilters: [], projectFilters: [], groupMode: "project" });
  });
  vi.restoreAllMocks();
});

async function mountSidebar(options: {
  compact: boolean;
  projectKind?: "git" | "non_git";
  multiplicity?: boolean;
}): Promise<HTMLDivElement> {
  const { compact, projectKind = "git", multiplicity = true } = options;
  await page.viewport(compact ? 390 : 1280, compact ? 844 : 800);
  seedSidebarSession({ projectKind, multiplicity });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  container.style.width = compact ? "390px" : "320px";
  container.style.height = "700px";
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <Providers compact={compact} queryClient={queryClient}>
        <View style={compact ? COMPACT_CONTAINER_STYLE : POINTER_CONTAINER_STYLE}>
          <SidebarListHarness />
        </View>
      </Providers>,
    );
  });
  mounted.push({ root, container });
  await expect
    .poll(() => container.querySelector(`[data-testid="sidebar-project-row-${PROJECT_ID}"]`))
    .not.toBeNull();
  return container;
}

function byTestId(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function required(container: HTMLElement, testId: string): HTMLElement {
  const element = byTestId(container, testId);
  if (!element) throw new Error(`Missing ${testId}`);
  return element;
}

const ROW_ID = `sidebar-project-row-${PROJECT_ID}`;
const FOLD_ID = `sidebar-project-fold-${PROJECT_ID}`;
const WORKSPACE_ROW_ID = `sidebar-workspace-row-${SERVER_ID}:ws-main`;

function pressRow(container: HTMLElement) {
  act(() => required(container, ROW_ID).click());
}

function pressFold(container: HTMLElement) {
  act(() => required(container, FOLD_ID).click());
}

describe("project header without plugins", () => {
  it("folds on a name press and keeps the row's own aria-expanded", async () => {
    setInstalledPlugins([]);
    const container = await mountSidebar({ compact: false });

    expect(required(container, ROW_ID).getAttribute("aria-expanded")).toBe("true");
    expect(byTestId(container, WORKSPACE_ROW_ID)).not.toBeNull();

    pressRow(container);

    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-expanded"))
      .toBe("false");
    expect(byTestId(container, WORKSPACE_ROW_ID)).toBeNull();
  });
});

describe("project header items", () => {
  it("claims the name press: the claim runs and the project does not fold", async () => {
    const probe = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "claim-item")).not.toBeNull();
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");
    expect(required(container, ROW_ID).hasAttribute("aria-expanded")).toBe(false);

    pressRow(container);

    expect(probe.claim).toHaveBeenCalledTimes(1);
    expect(required(container, FOLD_ID).getAttribute("aria-expanded")).toBe("true");
    expect(byTestId(container, WORKSPACE_ROW_ID)).not.toBeNull();
  });

  it("folds from its own fold target with or without a claim, once per press", async () => {
    const probe = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "claim-item")).not.toBeNull();
    expect(required(container, FOLD_ID).getAttribute("aria-expanded")).toBe("true");
    expect(required(container, FOLD_ID).getAttribute("aria-label")).toBe("Collapse header");

    pressFold(container);

    await expect
      .poll(() => required(container, FOLD_ID).getAttribute("aria-expanded"))
      .toBe("false");
    expect(required(container, FOLD_ID).getAttribute("aria-label")).toBe("Expand header");
    expect(byTestId(container, WORKSPACE_ROW_ID)).toBeNull();
    expect(probe.claim).not.toHaveBeenCalled();

    pressFold(container);

    await expect
      .poll(() => required(container, FOLD_ID).getAttribute("aria-expanded"))
      .toBe("true");
    expect(probe.claim).not.toHaveBeenCalled();
  });

  it("folds from the fold target without a claim, and the row does not press as well", async () => {
    const marker = makeMarkerItem("marker-item");
    setInstalledPlugins([
      makePlugin("marker", SERVER_ID, [{ id: "marker", title: "Marker", Component: marker }]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "marker-item")).not.toBeNull();
    expect(required(container, ROW_ID).getAttribute("aria-expanded")).toBe("true");

    pressFold(container);

    // A second row press would fold the project back open.
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-expanded"))
      .toBe("false");
    expect(required(container, FOLD_ID).getAttribute("aria-expanded")).toBe("false");
  });

  it("draws items only on projects placed on the plugin's host, before the + and the chevron", async () => {
    setInstalledPlugins([
      makePlugin("here", SERVER_ID, [
        { id: "here", title: "Here", Component: makeMarkerItem("here-item") },
      ]),
      makePlugin("elsewhere", OTHER_SERVER_ID, [
        { id: "elsewhere", title: "Elsewhere", Component: makeMarkerItem("elsewhere-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "here-item")).not.toBeNull();

    expect(byTestId(container, "elsewhere-item")).toBeNull();
    const item = required(container, "here-item").getBoundingClientRect();
    const plus = required(
      container,
      `sidebar-project-new-worktree-${PROJECT_ID}`,
    ).getBoundingClientRect();
    const chevron = required(container, "sidebar-group-chevron").getBoundingClientRect();
    expect(item.right).toBeLessThanOrEqual(plus.left + 0.5);
    expect(plus.right).toBeLessThanOrEqual(chevron.left + 0.5);
  });

  it("keeps claimNamePress and navigation stable across re-renders", async () => {
    const probe = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "claim-item")).not.toBeNull();
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");

    pressFold(container);
    await expect
      .poll(() => required(container, FOLD_ID).getAttribute("aria-expanded"))
      .toBe("false");
    pressFold(container);
    await expect
      .poll(() => required(container, FOLD_ID).getAttribute("aria-expanded"))
      .toBe("true");

    expect(probe.effectRuns).toBe(1);
    expect(probe.navigationSeen.size).toBe(1);
  });

  it("draws items on a touch header that has no + button", async () => {
    setInstalledPlugins([
      makePlugin("here", SERVER_ID, [
        { id: "here", title: "Here", Component: makeMarkerItem("here-item") },
      ]),
    ]);
    const container = await mountSidebar({
      compact: true,
      projectKind: "non_git",
      multiplicity: false,
    });
    await expect.poll(() => byTestId(container, "here-item")).not.toBeNull();

    expect(byTestId(container, `sidebar-project-new-worktree-${PROJECT_ID}`)).toBeNull();
    expect(byTestId(container, `sidebar-project-chevron-${PROJECT_ID}`)).not.toBeNull();
  });

  it("folds from the inline chevron on a touch header", async () => {
    const probe = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: true });
    await expect.poll(() => byTestId(container, "claim-item")).not.toBeNull();
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");

    pressFold(container);

    await expect
      .poll(() => required(container, FOLD_ID).getAttribute("aria-expanded"))
      .toBe("false");
    expect(probe.claim).not.toHaveBeenCalled();
  });

  it("gives the name back when the claiming item unmounts", async () => {
    const probe = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");

    replaceInstalledPlugins([]);

    await expect.poll(() => byTestId(container, "claim-item")).toBeNull();
    expect(required(container, ROW_ID).getAttribute("aria-label")).toBeNull();
    expect(required(container, ROW_ID).getAttribute("aria-expanded")).toBe("true");
    pressRow(container);
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-expanded"))
      .toBe("false");
  });

  it("gives the name back when a claiming item throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const claim = vi.fn();
    const crash = { run: () => undefined as void };
    function ThrowingItem({ claimNamePress }: PluginProjectHeaderItemProps) {
      const [broken, setBroken] = React.useState(false);
      crash.run = () => setBroken(true);
      useEffect(() => {
        claimNamePress({ label: "Open coordinator chat", onPress: claim });
      }, [claimNamePress]);
      if (broken) throw new Error("item crashed");
      return <View testID="throwing-item" />;
    }
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: ThrowingItem },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");

    act(() => crash.run());

    await expect.poll(() => byTestId(container, "throwing-item")).toBeNull();
    await expect.poll(() => required(container, ROW_ID).getAttribute("aria-label")).toBeNull();
    pressRow(container);
    expect(claim).not.toHaveBeenCalled();
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-expanded"))
      .toBe("false");
  });

  it("lets the first item in header order win and the next one take over after a release", async () => {
    const first = makeProbe();
    const second = makeProbe();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "one", title: "One", Component: makeClaimingItem(first, "item-one") },
        { id: "two", title: "Two", Component: makeClaimingItem(second, "item-two") },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "item-two")).not.toBeNull();
    await expect.poll(() => required(container, ROW_ID).getAttribute("aria-label")).not.toBeNull();

    pressRow(container);
    expect(first.claim).toHaveBeenCalledTimes(1);
    expect(second.claim).not.toHaveBeenCalled();

    replaceInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "two", title: "Two", Component: makeClaimingItem(second, "item-two") },
      ]),
    ]);
    await expect.poll(() => byTestId(container, "item-one")).toBeNull();

    pressRow(container);
    expect(second.claim).toHaveBeenCalledTimes(1);
  });

  it("leaves a press on an item's own Pressable to the item: no fold and no claim", async () => {
    const probe = makeProbe();
    const ownPress = vi.fn();
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        { id: "claim", title: "Coordinator", Component: makeClaimingItem(probe, "claim-item") },
        { id: "own", title: "Own", Component: makeOwnPressItem("own-press", ownPress) },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "own-press")).not.toBeNull();
    await expect
      .poll(() => required(container, ROW_ID).getAttribute("aria-label"))
      .toBe("Open coordinator chat");

    act(() => required(container, "own-press").click());

    expect(ownPress).toHaveBeenCalledTimes(1);
    expect(probe.claim).not.toHaveBeenCalled();
    expect(required(container, FOLD_ID).getAttribute("aria-expanded")).toBe("true");
    expect(byTestId(container, WORKSPACE_ROW_ID)).not.toBeNull();
  });

  it("does not re-render an item when the pointer enters or leaves the header", async () => {
    const probe = { renders: 0 };
    setInstalledPlugins([
      makePlugin("counting", SERVER_ID, [
        { id: "counting", title: "Counting", Component: makeRenderCountingItem(probe) },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "counting-item")).not.toBeNull();
    const plus = required(container, `sidebar-project-new-worktree-${PROJECT_ID}`);
    const rendersBeforeHover = probe.renders;

    // The "+" shows only while the header is hovered, so it proves the header's hover state changed.
    await page.getByTestId(ROW_ID).hover();
    await expect.poll(() => getComputedStyle(plus).opacity).toBe("1");
    await page.getByTestId(WORKSPACE_ROW_ID).hover();
    await expect.poll(() => getComputedStyle(plus).opacity).toBe("0");

    expect(probe.renders).toBe(rendersBeforeHover);
  });
});

const GLYPH_STATUSES = [
  "needs_input",
  "failed",
  "running",
  "waiting",
  "attention",
  "done",
] as const;

function mountIndicator(props: SidebarStatusIndicatorProps): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<SidebarStatusIndicator {...props} />));
  mounted.push({ root, container });
  return container;
}

/** What the glyph draws inside the slot: inner testIDs, the icon name, and the fill of a dot. */
function glyphSignature(slot: HTMLElement): string {
  const glyph = slot.firstElementChild;
  if (!glyph) return "empty";
  const inner = [glyph, ...glyph.querySelectorAll("*")]
    .map((node) => node.getAttribute("data-testid") ?? node.getAttribute("data-icon"))
    .filter(Boolean)
    .join(",");
  const style = getComputedStyle(glyph);
  return `${inner}|${style.backgroundColor}|${style.opacity}`;
}

describe("SidebarStatusIndicator", () => {
  it("draws a different glyph for each status", async () => {
    const signatures = new Map<string, string>();
    for (const status of GLYPH_STATUSES) {
      const container = mountIndicator({ status });
      await expect
        .poll(() => byTestId(container, `sidebar-status-indicator-${status}`))
        .not.toBeNull();
      const slot = required(container, `sidebar-status-indicator-${status}`);
      expect(slot.childElementCount).toBe(1);
      signatures.set(status, glyphSignature(slot));
    }

    expect(signatures.get("running")).toContain("status-ring");
    expect(signatures.get("waiting")).toContain("status-waiting-ring");
    expect(signatures.get("needs_input")).toContain("CircleAlert");
    expect(new Set(signatures.values()).size).toBe(GLYPH_STATUSES.length);
  });

  it("names the glyph from its accessibilityLabel", async () => {
    const container = mountIndicator({
      status: "needs_input",
      accessibilityLabel: "Waiting for you",
    });

    await expect
      .poll(() => byTestId(container, "sidebar-status-indicator-needs_input"))
      .not.toBeNull();
    const slot = required(container, "sidebar-status-indicator-needs_input");
    expect(slot.getAttribute("aria-label")).toBe("Waiting for you");
    expect(slot.getAttribute("role")).toBe("img");
  });

  it("falls back to the item title, and an explicit label wins over it", async () => {
    setInstalledPlugins([
      makePlugin("coordinator", SERVER_ID, [
        {
          id: "plain",
          title: "Coordinator",
          Component: makeStatusItem("plain-item", { status: "failed" }),
        },
        {
          id: "labelled",
          title: "Reviewer",
          Component: makeStatusItem("labelled-item", {
            status: "needs_input",
            accessibilityLabel: "Reviewer, needs input",
          }),
        },
      ]),
    ]);
    const container = await mountSidebar({ compact: false });
    await expect.poll(() => byTestId(container, "labelled-item")).not.toBeNull();

    const plain = required(container, "plain-item").querySelector("[role='img']");
    const labelled = required(container, "labelled-item").querySelector("[role='img']");
    expect(plain?.getAttribute("aria-label")).toBe("Coordinator");
    expect(labelled?.getAttribute("aria-label")).toBe("Reviewer, needs input");
  });
});
