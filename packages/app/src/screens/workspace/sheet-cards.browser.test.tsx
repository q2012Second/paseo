import React, { act, useEffect, type ReactNode } from "react";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { PortalHost, PortalProvider } from "@gorhom/portal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NavigationContext } from "expo-router/react-navigation";
import FileText from "lucide-react-native/icons/file-text";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { AssistantFileLinkResolverProvider } from "@/assistant-file-links";
import { RetainedPanel } from "@/components/retained-panel";
import {
  ComposerEditingSessionsProvider,
  WorkspaceComposerEditingSessionsProvider,
} from "@/composer/editing-session";
import { ToastProvider } from "@/contexts/toast-context";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { DiffDocumentWorkspaceCacheProvider } from "@/git/diff-document/workspace-cache";
import { i18n } from "@/i18n/i18next";
import { KeyboardRoot } from "@/keyboard";
import { setPanelInstanceAttributes } from "@/panels/panel-instance-attributes";
import { definePanel, registerPanel } from "@/panels/panel-registry";
import { SheetCards } from "@/screens/workspace/sheet-cards";
import { SheetPaneHostProvider, type SheetPaneHost } from "@/screens/workspace/sheet-pane";
import { buildWorkspacePaneContentModel } from "@/screens/workspace/workspace-pane-content";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { closeWorkspaceTab } from "@/workspace-tabs/close";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

const SERVER_ID = "server-1";
const WORKSPACE_ID = "workspace-1";
const KEY = buildWorkspaceTabPersistenceKey({ serverId: SERVER_ID, workspaceId: WORKSPACE_ID });
if (!KEY) throw new Error("workspace key");
const WORKSPACE_KEY = KEY;
const PANEL_IDENTITY = { serverId: SERVER_ID, workspaceId: WORKSPACE_ID };
const SAFE_AREA = {
  frame: { x: 0, y: 0, width: 1280, height: 800 },
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
};
const NOOP = () => {};
const TEST_NAVIGATION = {
  isFocused: () => true,
  addListener: () => NOOP,
  dispatch: NOOP,
  canGoBack: () => false,
} as never;
const queryClient = new QueryClient();

/** How many times a file body has mounted: a remount would drop an editor's unsaved buffer. */
let filePreviewMounts = 0;

function FilePreview() {
  useEffect(() => {
    filePreviewMounts += 1;
  }, []);
  return <Text testID="file-preview">File body</Text>;
}

// The workspace screen registers the real file panel; this one keeps the card's body simple.
registerPanel(
  definePanel("file", {
    component: FilePreview,
    useDescriptor: (target) => ({
      label: target.path,
      subtitle: "",
      tooltip: target.path,
      titleState: "ready",
      icon: FileText,
      statusBucket: null,
    }),
  }),
);

const buildContent: SheetPaneHost["buildContent"] = (tab, closeCurrentTab) =>
  buildWorkspacePaneContentModel({
    tab,
    normalizedServerId: SERVER_ID,
    normalizedWorkspaceId: WORKSPACE_ID,
    host: "main",
    onOpenTab: NOOP,
    onOpenPreferredTarget: NOOP,
    onOpenTargetToSide: NOOP,
    onCloseCurrentTab: closeCurrentTab,
    onRetargetCurrentTab: NOOP,
    onSetCurrentTabState: NOOP,
    onOpenWorkspaceFile: NOOP,
    onOpenImportSheet: NOOP,
  });
const HOST_IDENTITY = {
  workspaceKey: WORKSPACE_KEY,
  serverId: SERVER_ID,
  workspaceId: WORKSPACE_ID,
};
const ON_SCREEN_HOST: SheetPaneHost = { ...HOST_IDENTITY, isWorkspaceFocused: true, buildContent };
const OFF_SCREEN_HOST: SheetPaneHost = {
  ...HOST_IDENTITY,
  isWorkspaceFocused: false,
  buildContent,
};

async function closeTab(tabId: string): Promise<void> {
  await closeWorkspaceTab(WORKSPACE_KEY, tabId);
}

function OverlayProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <KeyboardRoot>
        <PortalProvider>
          <BottomSheetModalProvider>
            {children}
            <PortalHost name="modal" />
          </BottomSheetModalProvider>
        </PortalProvider>
      </KeyboardRoot>
    </ToastProvider>
  );
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <NavigationContext.Provider value={TEST_NAVIGATION}>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider initialMetrics={SAFE_AREA}>
            <ViewportProvider>
              <CoreRegistriesProvider>
                <OverlayProviders>{children}</OverlayProviders>
              </CoreRegistriesProvider>
            </ViewportProvider>
          </SafeAreaProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </NavigationContext.Provider>
  );
}

function WorkspaceEnvironment({ onScreen, children }: { onScreen: boolean; children: ReactNode }) {
  return (
    <ComposerEditingSessionsProvider>
      <WorkspaceComposerEditingSessionsProvider workspaceKey={WORKSPACE_KEY} tabIds={[]}>
        <DiffDocumentWorkspaceCacheProvider>
          <AssistantFileLinkResolverProvider workspaceRoot="/work/app" onOpenWorkspaceFile={NOOP}>
            <SheetPaneHostProvider value={onScreen ? ON_SCREEN_HOST : OFF_SCREEN_HOST}>
              {children}
            </SheetPaneHostProvider>
          </AssistantFileLinkResolverProvider>
        </DiffDocumentWorkspaceCacheProvider>
      </WorkspaceComposerEditingSessionsProvider>
    </ComposerEditingSessionsProvider>
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

/**
 * Draws the cards in a workspace that the deck shows, or keeps mounted but hidden. The deck can
 * hide the panel a commit before the workspace reads as unfocused.
 */
function renderCards(onScreen: boolean, workspaceFocused = onScreen) {
  act(() =>
    root?.render(
      <Providers>
        <RetainedPanel active={onScreen}>
          <WorkspaceEnvironment onScreen={workspaceFocused}>
            <SheetCards onCloseTab={closeTab} />
          </WorkspaceEnvironment>
        </RetainedPanel>
      </Providers>,
    ),
  );
}

function mountCards() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  renderCards(true);
}

/** Lets a close already under way finish. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function pressEscape() {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
}

/** Answers the unsaved-changes prompt with `answer`, and counts the prompts. */
function answerPrompts(answer: boolean): { prompts: number; restore: () => void } {
  const platform = globalThis as { confirm?: (message?: string) => boolean };
  const original = platform.confirm;
  const dialog = {
    prompts: 0,
    restore: () => {
      platform.confirm = original;
    },
  };
  platform.confirm = () => {
    dialog.prompts += 1;
    return answer;
  };
  return dialog;
}

function openCard(path: string): string {
  let tabId: string | null = null;
  act(() => {
    tabId = useWorkspaceLayoutStore.getState().openTab({
      workspaceKey: WORKSPACE_KEY,
      target: { kind: "file", path },
      intent: "reveal",
      asSheet: true,
    });
  });
  if (!tabId) throw new Error("The card did not open");
  return tabId;
}

function byTestId(testID: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${testID}"]`);
}

/** A hidden card stays in the page, so check that it paints. */
function cardShown(): boolean {
  return byTestId("sheet-card")?.checkVisibility() ?? false;
}

function sheetTabIds(): string[] {
  const sheets = useWorkspaceLayoutStore.getState().sheetsByWorkspace[WORKSPACE_KEY] ?? [];
  return sheets.map((sheet) => sheet.tab.tabId);
}

function layoutTabPaths(): string[] {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[WORKSPACE_KEY];
  if (!layout) return [];
  return collectAllTabs(layout.root).flatMap((tab) =>
    tab.target.kind === "file" ? [tab.target.path] : [],
  );
}

async function click(element: HTMLElement | null) {
  if (!element) throw new Error("Nothing to click");
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
}

describe("a file card on a wide layout", () => {
  beforeEach(async () => {
    await page.viewport(1280, 800);
    act(() => useWorkspaceLayoutStore.getState().setLayoutMode("split-panes"));
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    act(() => {
      useWorkspaceLayoutStore.setState({ sheetsByWorkspace: {}, layoutByWorkspace: {} });
      useWorkspaceLayoutStore.getState().setLayoutMode("compact");
    });
  });

  it("draws the file with its title and the card's actions, and no drag handle", () => {
    mountCards();
    openCard("src/notes.md");

    expect(byTestId("sheet-card")).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(
      "src/notes.md",
    );
    expect(byTestId("file-preview")?.textContent).toBe("File body");
    expect(byTestId("sheet-tab-header")?.textContent).toContain("src/notes.md");
    for (const action of [
      "sheet-tab-copy-content",
      "sheet-tab-open-beside",
      "sheet-tab-open-as-tab",
      "sheet-tab-close",
    ]) {
      expect(byTestId(action), action).not.toBeNull();
    }
    // The pane header holds the only Close.
    expect(document.querySelectorAll('[aria-label="Close"]')).toHaveLength(1);
  });

  it("leaves out Copy for an image", () => {
    mountCards();
    openCard("assets/shot.png");

    expect(byTestId("sheet-tab-open-as-tab")).not.toBeNull();
    expect(byTestId("sheet-tab-copy-content")).toBeNull();
  });

  it("closes through the guarded close", async () => {
    mountCards();
    const tabId = openCard("src/notes.md");
    expect(sheetTabIds()).toEqual([tabId]);

    await click(byTestId("sheet-tab-close"));

    expect(sheetTabIds()).toEqual([]);
    expect(layoutTabPaths()).toEqual([]);
  });

  it("closes on Escape", async () => {
    mountCards();
    openCard("src/notes.md");

    pressEscape();

    await vi.waitFor(() => expect(sheetTabIds()).toEqual([]));
    expect(layoutTabPaths()).toEqual([]);
  });

  it("stays open when the user keeps unsaved changes", async () => {
    const dialog = answerPrompts(false);
    mountCards();
    const tabId = openCard("src/notes.md");
    setPanelInstanceAttributes({ ...PANEL_IDENTITY, tabId }, { modified: true });
    try {
      await click(byTestId("sheet-tab-close"));

      await vi.waitFor(() => expect(dialog.prompts).toBe(1));
      expect(sheetTabIds()).toEqual([tabId]);
      expect(byTestId("sheet-card")).not.toBeNull();
    } finally {
      setPanelInstanceAttributes({ ...PANEL_IDENTITY, tabId }, { modified: false });
      dialog.restore();
    }
  });

  it.each([
    ["together", true],
    ["panel first", false],
  ])(
    "only hides while its workspace is off screen (%s), and shows again on return",
    async (_order, focusDropsWithPanel) => {
      const dialog = answerPrompts(true);
      mountCards();
      const tabId = openCard("src/notes.md");
      setPanelInstanceAttributes({ ...PANEL_IDENTITY, tabId }, { modified: true });
      const mountsBefore = filePreviewMounts;
      try {
        if (!focusDropsWithPanel) renderCards(false, true);
        renderCards(false);
        await settle();

        expect(dialog.prompts).toBe(0);
        expect(sheetTabIds()).toEqual([tabId]);
        expect(cardShown()).toBe(false);

        pressEscape();
        await settle();
        expect(dialog.prompts).toBe(0);
        expect(sheetTabIds()).toEqual([tabId]);

        renderCards(true);

        expect(cardShown()).toBe(true);
        expect(byTestId("sheet-tab-header")?.textContent).toContain("src/notes.md");
        // The body stayed mounted while hidden, so an editor keeps its buffer.
        expect(filePreviewMounts).toBe(mountsBefore);
      } finally {
        setPanelInstanceAttributes({ ...PANEL_IDENTITY, tabId }, { modified: false });
        dialog.restore();
      }
    },
  );

  it("waits for its workspace to come on screen before it shows", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    renderCards(false);
    openCard("src/notes.md");

    expect(byTestId("sheet-card")).toBeNull();

    renderCards(true);

    expect(cardShown()).toBe(true);
  });

  it("closes from the backdrop", async () => {
    mountCards();
    openCard("src/notes.md");

    await click(document.querySelector<HTMLElement>('[aria-label="Dismiss"]'));

    expect(sheetTabIds()).toEqual([]);
    expect(layoutTabPaths()).toEqual([]);
  });

  it("moves the file beside the chat", async () => {
    mountCards();
    openCard("src/notes.md");

    await click(byTestId("sheet-tab-open-beside"));

    expect(sheetTabIds()).toEqual([]);
    expect(layoutTabPaths()).toEqual(["src/notes.md"]);
    const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[WORKSPACE_KEY];
    expect(useWorkspaceLayoutStore.getState().sidePaneIdByWorkspace[WORKSPACE_KEY]).toBe(
      layout ? layout.focusedPaneId : undefined,
    );
  });

  it("shows only the top card", () => {
    mountCards();
    openCard("src/first.md");
    openCard("src/second.md");

    expect(document.querySelectorAll('[data-testid="sheet-card"]')).toHaveLength(1);
    expect(byTestId("sheet-tab-header")?.textContent).toContain("src/second.md");
  });
});
