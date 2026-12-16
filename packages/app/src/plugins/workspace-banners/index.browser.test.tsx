import React, { act, useCallback, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Pressable, Text, View } from "react-native";
import { createPaseoApi } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PortalProvider } from "@gorhom/portal";
import { router } from "expo-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { PluginWorkspaceBannerProps } from "@getpaseo/plugin/client";
import { PluginTranslationRuntime } from "@getpaseo/plugin/client/host";
import type { ToastApi } from "@/components/toast-host";
import { FloatingPanelPortalHost } from "@/components/ui/floating-panel-portal";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { pluginRegistry } from "../registry";
import type { InstalledPlugin } from "../types";
import { PluginWorkspaceBanners, WORKSPACE_BANNER_MAX_HEIGHT } from "./index";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => vi.stubGlobal("React", React));

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

const mounted: Mounted[] = [];

function mount(node: ReactNode, toast: ToastApi): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <PortalProvider>
          <CoreRegistriesProvider>
            <ToastApiProvider api={toast}>
              {node}
              <FloatingPanelPortalHost />
            </ToastApiProvider>
          </CoreRegistriesProvider>
        </PortalProvider>
      </QueryClientProvider>,
    ),
  );
  mounted.push({ root, container });
  return container;
}

function makePlugin(
  id: string,
  serverId: string,
  workspaceBanners: InstalledPlugin["workspaceBanners"],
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
        clientId: `workspace-banners-test-${id}`,
        reconnect: { enabled: false },
      }),
    ),
    invoke: async () => undefined,
    subscribe: () => {
      throw new Error("Subscriptions are not used here");
    },
    cleanup: () => undefined,
    settingsScreens: [],
    surfaces: [{ id: "details", title: "Details", Component: () => null }],
    sidebarViews: [],
    sidebarItems: { header: [], footer: [] },
    legacySidebarItems: [],
    workspaceRowBadgeItems: [],
    projectHeaderItems: [],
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
    workspaceBanners,
    timelineTransformers: [],
    timelineRenderers: [],
    notificationOpenHandlers: [],
  };
}

function setInstalledPlugins(plugins: InstalledPlugin[]) {
  vi.spyOn(pluginRegistry, "getSnapshot").mockReturnValue(plugins);
  vi.spyOn(pluginRegistry, "subscribe").mockImplementation(() => () => {});
}

function makeToast(): ToastApi {
  return {
    show: vi.fn(),
    error: vi.fn(),
  } as unknown as ToastApi;
}

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  vi.restoreAllMocks();
});

const BANNERS_SELECTOR = '[data-testid="plugin-workspace-banners"]';
const hostWidth600Style = { width: 600 };
const tallBannerStyle = { height: 300 };

describe("PluginWorkspaceBanners", () => {
  beforeEach(async () => {
    await page.viewport(1280, 900);
  });

  it("mounts banners in plugin then registration order on the matching host and passes props", () => {
    const pushSpy = vi.spyOn(router, "push").mockImplementation(() => undefined);
    const received: PluginWorkspaceBannerProps[] = [];
    const pluginOne = makePlugin("plugin-one", "host-a", [
      {
        id: "first",
        Component: function FirstBanner(props: PluginWorkspaceBannerProps) {
          received.push(props);
          const { workspaceId, openScreen } = props;
          const handlePress = useCallback(
            () => openScreen({ screenId: "details", params: { workspaceId } }),
            [openScreen, workspaceId],
          );
          return (
            <Pressable accessibilityRole="button" onPress={handlePress}>
              <Text>{`one:${workspaceId}`}</Text>
            </Pressable>
          );
        },
      },
      {
        id: "second",
        Component({ workspaceId }: PluginWorkspaceBannerProps) {
          return <Text>{`two:${workspaceId}`}</Text>;
        },
      },
    ]);
    const pluginTwo = makePlugin("plugin-two", "host-a", [
      {
        id: "third",
        Component({ workspaceId }: PluginWorkspaceBannerProps) {
          return <Text>{`three:${workspaceId}`}</Text>;
        },
      },
    ]);
    const foreignPlugin = makePlugin("plugin-other", "host-b", [
      {
        id: "foreign",
        Component() {
          return <Text>foreign-host-banner</Text>;
        },
      },
    ]);
    setInstalledPlugins([pluginOne, pluginTwo, foreignPlugin]);

    const container = mount(
      <View style={hostWidth600Style}>
        <PluginWorkspaceBanners serverId="host-a" workspaceId="workspace-1" />
      </View>,
      makeToast(),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("one:workspace-1");
    expect(text.indexOf("one:workspace-1")).toBeLessThan(text.indexOf("two:workspace-1"));
    expect(text.indexOf("two:workspace-1")).toBeLessThan(text.indexOf("three:workspace-1"));
    expect(text).not.toContain("foreign-host-banner");

    const props = received[0];
    expect(props.workspaceId).toBe("workspace-1");
    expect(props.host.id).toBe("host-a");
    expect(props.theme.colors.foreground).toBeTypeOf("string");
    expect(props.layout.compact).toBe(false);
    expect(props.navigation?.openWorkspace).toBeTypeOf("function");

    const button = container.querySelector('[role="button"]') as HTMLElement;
    act(() => {
      button.click();
    });
    expect(pushSpy).toHaveBeenCalledWith(
      "/h/host-a/plugin/plugin-one/surface/details?param.workspaceId=workspace-1",
    );
  });

  it("renders no node when no plugin on the host has a banner", () => {
    setInstalledPlugins([
      makePlugin("no-banners", "host-a", []),
      makePlugin("foreign", "host-b", [{ id: "x", Component: () => <Text>x</Text> }]),
    ]);
    const container = mount(
      <PluginWorkspaceBanners serverId="host-a" workspaceId="workspace-1" />,
      makeToast(),
    );
    expect(container.querySelector(BANNERS_SELECTOR)).toBeNull();
  });

  it("takes no height when every banner returns null", () => {
    setInstalledPlugins([
      makePlugin("null-only", "host-a", [
        { id: "a", Component: () => null },
        { id: "b", Component: () => null },
      ]),
    ]);
    const container = mount(
      <PluginWorkspaceBanners serverId="host-a" workspaceId="workspace-1" />,
      makeToast(),
    );
    const hostBox = container.querySelector(BANNERS_SELECTOR) as HTMLElement;
    expect(hostBox.getBoundingClientRect().height).toBe(0);
  });

  it("caps a tall banner and scrolls inside", () => {
    setInstalledPlugins([
      makePlugin("tall", "host-a", [
        {
          id: "tall",
          Component() {
            return <View style={tallBannerStyle} testID="tall-banner-content" />;
          },
        },
      ]),
    ]);
    const container = mount(
      <PluginWorkspaceBanners serverId="host-a" workspaceId="workspace-1" />,
      makeToast(),
    );
    const hostBox = container.querySelector(BANNERS_SELECTOR) as HTMLElement;
    expect(getComputedStyle(hostBox).maxHeight).toBe(`${WORKSPACE_BANNER_MAX_HEIGHT}px`);
    expect(WORKSPACE_BANNER_MAX_HEIGHT).toBe(96);
    expect(hostBox.getBoundingClientRect().height).toBe(WORKSPACE_BANNER_MAX_HEIGHT);
    expect(getComputedStyle(hostBox).overflowY).toMatch(/auto|scroll/);
    expect(hostBox.scrollHeight).toBeGreaterThan(hostBox.clientHeight);
  });

  it("draws nothing for a throwing banner, keeps siblings and remounts on workspace change", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setInstalledPlugins([
      makePlugin("broken", "host-a", [
        {
          id: "boom",
          Component({ workspaceId }: PluginWorkspaceBannerProps) {
            if (workspaceId === "workspace-bad") throw new Error("boom in banner");
            return <Text>{`ok:${workspaceId}`}</Text>;
          },
        },
      ]),
      makePlugin("healthy", "host-a", [
        {
          id: "healthy",
          Component({ workspaceId }: PluginWorkspaceBannerProps) {
            return <Text>{`healthy:${workspaceId}`}</Text>;
          },
        },
      ]),
    ]);

    function Harness() {
      const [workspaceId, setWorkspaceId] = useState("workspace-bad");
      const switchWorkspace = useCallback(() => setWorkspaceId("workspace-good"), []);
      return (
        <>
          <Pressable accessibilityRole="button" onPress={switchWorkspace}>
            <Text>Switch workspace</Text>
          </Pressable>
          <PluginWorkspaceBanners serverId="host-a" workspaceId={workspaceId} />
        </>
      );
    }

    const container = mount(<Harness />, makeToast());
    const bannersBox = container.querySelector(BANNERS_SELECTOR) as HTMLElement;
    expect(bannersBox.textContent).toBe("healthy:workspace-bad");
    expect(container.textContent).not.toContain("Plugin failed");
    expect(container.textContent).not.toContain("boom in banner");

    act(() => {
      (container.querySelector('[role="button"]') as HTMLElement).click();
    });
    // A new scroll container, so the previous workspace's scroll offset does not carry over.
    const nextBannersBox = container.querySelector(BANNERS_SELECTOR) as HTMLElement;
    expect(nextBannersBox).not.toBe(bannersBox);
    expect(bannersBox.isConnected).toBe(false);
    expect(nextBannersBox.textContent).toContain("ok:workspace-good");
    expect(nextBannersBox.textContent).toContain("healthy:workspace-good");
  });

  it("does not move focus when banners mount", () => {
    setInstalledPlugins([
      makePlugin("quiet", "host-a", [{ id: "quiet", Component: () => <Text>quiet-banner</Text> }]),
    ]);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    mount(<PluginWorkspaceBanners serverId="host-a" workspaceId="workspace-1" />, makeToast());
    expect(document.activeElement).toBe(input);
    input.remove();
  });
});
