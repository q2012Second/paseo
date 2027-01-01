import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import React, { useCallback, useState, type ComponentType } from "react";
import { I18nextProvider } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
  type EdgeInsets,
} from "react-native-safe-area-context";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { i18n } from "@/i18n/i18next";
import {
  getHostRuntimeStore,
  type HostRuntimeController,
  type HostRuntimeSnapshot,
} from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { seedSessionHosts } from "@/test/seed-session";
import {
  expectClearsBottomInset,
  expectConsumesBottomInsetOnce,
  expectPreservesZeroBottomInset,
} from "@/test/safe-area-inset";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { stubModalSheetRequire } from "@/test-utils/modal-sheet-require";
import { pluginExecutionApprovals } from "./execution-approval";
import { Modal } from "./react-native/modal";
import { pluginRegistry } from "./registry";
import { PluginSurfaceScreenView } from "./surface-screen";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { catalogFixture } from "@/plugins/catalog-fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => vi.stubGlobal("React", React));

const SERVER_ID = "screen-safe-area-server";
const PLUGIN_ID = "screen-safe-area-plugin";
const FILL_STYLE = { flex: 1, minHeight: 0 };
const BAR_STYLE = { padding: 12 };
const IDENTITY = { kind: "surface" as const, id: "main" };
const SCREEN_PARAMS = {};
const INSETS_48: EdgeInsets = { top: 24, right: 0, bottom: 48, left: 0 };
const INSETS_34: EdgeInsets = { top: 47, right: 0, bottom: 34, left: 0 };
const INSETS_0: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const noop = () => {};

function setHostRuntimeSnapshot(
  serverId: string,
  patch: Partial<Omit<HostRuntimeSnapshot, "serverId" | "clientGeneration">>,
) {
  const controllers = (
    getHostRuntimeStore() as unknown as {
      controllers: Map<string, HostRuntimeController>;
    }
  ).controllers;
  const controller = controllers.get(serverId);
  if (!controller) throw new Error(`Missing controller for ${serverId}`);
  (
    controller as unknown as {
      updateSnapshot: (
        patch: Partial<Omit<HostRuntimeSnapshot, "serverId" | "clientGeneration">>,
      ) => void;
    }
  ).updateSnapshot(patch);
}

function setHostRuntimeClient(serverId: string, client: DaemonClient | null) {
  setHostRuntimeSnapshot(serverId, { client });
}

function createFakeClient() {
  const client = new DaemonClient({
    url: "ws://127.0.0.1:1",
    clientId: "screen-safe-area-test",
    reconnect: { enabled: false },
  });
  Object.assign(client, {
    observeEvents: () => ({
      ready: Promise.resolve({ subscriptionId: "events" }),
      subscribe: () => noop,
      release: async () => undefined,
    }),
  });
  return client;
}

function ProbeScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View style={FILL_STYLE}>
      <View style={FILL_STYLE}>
        <Text testID="screen-descendant-insets">{`${insets.top}|${insets.bottom}`}</Text>
      </View>
      <View testID="screen-bottom-bar" style={BAR_STYLE}>
        <Text>Submit</Text>
      </View>
    </View>
  );
}

function installScreenPlugin(Component: ComponentType<PluginScreenProps> = ProbeScreen) {
  const client = createFakeClient();
  setHostRuntimeClient(SERVER_ID, client);
  pluginExecutionApprovals.setDecision(SERVER_ID, PLUGIN_ID, "approved");
  pluginRegistry.installCatalog(
    SERVER_ID,
    [
      catalogFixture({
        id: PLUGIN_ID,
        requirements: { paseo: ">=0.8.0" },
        clientBundle: `(function(require) {
          const React = require("react");
          const { Text } = require("react-native");
          return { default: function(client) {
            client.addScreen({
              id: "main",
              title: "QA Screen",
              Component: () => React.createElement(Text, null, "placeholder"),
            });
            return function() {};
          }};
        })`,
      }),
    ],
    { client, audio: { play: async () => 0 } },
  );
  const plugin = pluginRegistry.getSnapshot().find((p) => p.id === PLUGIN_ID);
  if (!plugin) throw new Error("Failed to install screen plugin");
  plugin.surfaces[0] = { ...plugin.surfaces[0]!, Component };
}

const SCREEN_PROBE = {
  renderSubject: () => (
    <CoreRegistriesProvider>
      <PluginSurfaceScreenView
        serverId={SERVER_ID}
        pluginId={PLUGIN_ID}
        identity={IDENTITY}
        params={SCREEN_PARAMS}
        focused
        onClose={noop}
      />
    </CoreRegistriesProvider>
  ),
  barTestID: "screen-bottom-bar",
  descendantTestID: "screen-descendant-insets",
};

beforeEach(async () => {
  useSessionStore.setState((state) => ({ ...state, sessions: {} }));
  seedSessionHosts([SERVER_ID]);
  await vi.waitFor(() =>
    expect(useSessionStore.getState().sessions[SERVER_ID]?.hasRestoredCachedDirectory).toBe(true),
  );
});

afterEach(() => {
  cleanup();
  pluginRegistry.removeHost(SERVER_ID);
  pluginExecutionApprovals.clearHost(SERVER_ID);
  seedSessionHosts([]);
});

describe("PluginSurfaceScreen bottom safe-area inset (browser)", () => {
  it.each([
    { label: "48", insets: INSETS_48 },
    { label: "34", insets: INSETS_34 },
  ])(
    "clears screen bottom=$label relative to zero inset and zeroes descendant bottom inset",
    ({ insets }) => {
      installScreenPlugin();
      expectClearsBottomInset({
        ...SCREEN_PROBE,
        insets,
        expectedDescendantInsets: `${insets.top}|0`,
      });
    },
  );

  it("offers Allow on a declined plugin's screen through the shared blocked state", async () => {
    installScreenPlugin();
    await act(async () => {
      pluginExecutionApprovals.setDecision(SERVER_ID, PLUGIN_ID, "declined");
      pluginRegistry.pruneDisallowed(SERVER_ID);
    });
    setHostRuntimeSnapshot(SERVER_ID, { connectionStatus: "online" });
    pluginRegistry.setCatalogStatus(SERVER_ID, "ready");
    const view = render(
      <SafeAreaInsetsContext.Provider value={INSETS_0}>
        {SCREEN_PROBE.renderSubject()}
      </SafeAreaInsetsContext.Provider>,
    );

    expect(view.getByTestId("plugin-blocked-state")).toBeInstanceOf(HTMLElement);
    await act(async () => {
      view.getByTestId("plugin-blocked-allow").click();
    });
    expect(pluginExecutionApprovals.getEffectiveDecision(SERVER_ID, PLUGIN_ID)).toBe("approved");
  });

  it("consumes bottom safe-area inset once when nested inside SheetBottomInset", () => {
    installScreenPlugin();
    expectConsumesBottomInsetOnce({
      ...SCREEN_PROBE,
      insets: INSETS_48,
      expectedDescendantInsets: "24|0",
    });
  });

  it("preserves zero bottom inset for descendants when insets.bottom is 0", () => {
    installScreenPlugin();
    expectPreservesZeroBottomInset({
      ...SCREEN_PROBE,
      expectedDescendantInsets: "0|0",
    });
  });
});

const SAFE_AREA = { frame: { x: 0, y: 0, width: 1280, height: 800 }, insets: INSETS_0 };
const SILENT_TOAST = { show: () => () => {}, copied: () => {}, error: () => {} };
const SIDEWAYS_LIST_STYLE = { width: 200, height: 40 };
const WIDE_ROW_STYLE = { width: 2000, height: 40 };
const LONG_TEXT = "long ".repeat(200);

function renderScreen({
  Component,
  onClose,
  focused = true,
}: {
  Component?: ComponentType<PluginScreenProps>;
  onClose: () => void;
  focused?: boolean;
}) {
  installScreenPlugin(Component);
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <SafeAreaProvider initialMetrics={SAFE_AREA}>
          <ViewportProvider>
            <CoreRegistriesProvider>
              <ToastApiProvider api={SILENT_TOAST}>
                <PluginSurfaceScreenView
                  serverId={SERVER_ID}
                  pluginId={PLUGIN_ID}
                  identity={IDENTITY}
                  params={SCREEN_PARAMS}
                  focused={focused}
                  onClose={onClose}
                />
              </ToastApiProvider>
            </CoreRegistriesProvider>
          </ViewportProvider>
        </SafeAreaProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

function moveFingersRight(element: Element, count: number, init: WheelEventInit = {}) {
  act(() => {
    for (let index = 0; index < count; index += 1) {
      element.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: -25, ...init }),
      );
    }
  });
}

async function pauseBetweenGestures() {
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/** A whole swipe of 500 px, after the pause that ends the gesture before it. */
async function swipeRight(element: Element, init?: WheelEventInit) {
  await pauseBetweenGestures();
  moveFingersRight(element, 20, init);
}

function SidewaysListScreen() {
  return (
    <View style={FILL_STYLE}>
      <ScrollView horizontal style={SIDEWAYS_LIST_STYLE}>
        <View testID="sideways-row" style={WIDE_ROW_STYLE} />
      </ScrollView>
      <ScrollView style={SIDEWAYS_LIST_STYLE}>
        <View testID="tall-row" style={WIDE_ROW_STYLE} />
      </ScrollView>
      <input data-testid="long-input" readOnly value={LONG_TEXT} />
    </View>
  );
}

describe("PluginSurfaceScreen back swipe in a browser", () => {
  // The app remembers that it runs as the desktop app, so this has to come first.
  it("leaves the swipe to the browser", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });

    await swipeRight(view.getByTestId("screen-bottom-bar"));

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("PluginSurfaceScreen back swipe in the desktop app", () => {
  beforeEach(() => {
    const previousHost = window.paseoDesktop;
    window.paseoDesktop = { platform: "darwin" };
    onTestFinished(() => void (window.paseoDesktop = previousHost));
  });

  it("closes the screen once per swipe, as its close button does", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });

    await swipeRight(view.getByTestId("screen-bottom-bar"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await swipeRight(view.getByTestId("plugin-surface-title"));
    expect(onClose).toHaveBeenCalledTimes(2);

    act(() => view.getByTestId("plugin-surface-close").click());
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("closes the screen on a swipe right after a vertical scroll", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });
    const bar = view.getByTestId("screen-bottom-bar");

    await pauseBetweenGestures();
    bar.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 1200 }));
    moveFingersRight(bar, 20);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves the swipe to what scrolls sideways", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ Component: SidewaysListScreen, onClose });

    await swipeRight(view.getByTestId("sideways-row"));
    await swipeRight(view.getByTestId("long-input"));
    expect(onClose).not.toHaveBeenCalled();

    await swipeRight(view.getByTestId("tall-row"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["shiftKey", "ctrlKey"])("ignores a wheel with %s", async (modifier) => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });

    await swipeRight(view.getByTestId("screen-bottom-bar"), { [modifier]: true });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("ignores a swipe that something in the screen handles", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });
    const bar = view.getByTestId("screen-bottom-bar");
    bar.addEventListener("wheel", (event) => event.preventDefault(), { once: true });

    await swipeRight(bar);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("ignores a swipe while another screen has the focus", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose, focused: false });

    await swipeRight(view.getByTestId("screen-bottom-bar"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes back before a longer back swipe of the plugin's own can", async () => {
    const onClose = vi.fn();
    const view = renderScreen({ onClose });
    const bar = view.getByTestId("screen-bottom-bar");
    const ownBack = vi.fn();
    let distance = 0;
    bar.addEventListener("wheel", (event) => {
      distance -= event.deltaX;
      if (distance >= 120) ownBack();
    });

    await swipeRight(bar);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ownBack).not.toHaveBeenCalled();
  });

  it("keeps the inertia from the screen it went back to", async () => {
    const view = renderScreen({ onClose: () => view.unmount() });
    const onWheel = vi.fn();
    document.body.addEventListener("wheel", onWheel);
    onTestFinished(() => document.body.removeEventListener("wheel", onWheel));

    await swipeRight(view.getByTestId("screen-bottom-bar"));
    expect(view.queryByTestId("screen-bottom-bar")).toBeNull();
    const beforeInertia = onWheel.mock.calls.length;
    moveFingersRight(document.body, 20);
    expect(onWheel).toHaveBeenCalledTimes(beforeInertia);

    await swipeRight(document.body);
    expect(onWheel).toHaveBeenCalledTimes(beforeInertia + 20);
  });

  it("closes only the plugin window over the screen", async () => {
    stubModalSheetRequire();
    onTestFinished(() => void vi.unstubAllGlobals());
    const onClose = vi.fn();
    const onOpenChange = vi.fn();
    function WindowScreen() {
      const [open, setOpen] = useState(true);
      const changeOpen = useCallback((next: boolean) => {
        onOpenChange(next);
        setOpen(next);
      }, []);
      return (
        <View testID="screen-beneath" style={FILL_STYLE}>
          <Modal title="Details" open={open} onOpenChange={changeOpen}>
            <Modal.Content>
              <Text testID="window-body">Details</Text>
            </Modal.Content>
          </Modal>
        </View>
      );
    }
    const view = renderScreen({ Component: WindowScreen, onClose });

    await swipeRight(view.getByTestId("window-body"));
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onClose).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(view.queryByTestId("window-body")).toBeNull());
    await swipeRight(view.getByTestId("screen-beneath"));
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
