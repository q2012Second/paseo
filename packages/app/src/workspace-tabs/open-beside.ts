import { revealWorkspaceTab } from "./navigation";
import type { WebLinkPressOptions } from "@/assistant-file-links/web-link";
import type { ChatFileOpenLocation, OpenInSidePanePreferences } from "@/hooks/use-settings";
import {
  collectAllPanes,
  DEFAULT_PANE_ID,
  findPaneById,
  findPaneContainingTab,
  findTabById,
  findTabMatching,
  selectSheetTab,
  useWorkspaceLayoutStore,
  type WorkspaceTabPlacement,
} from "@/stores/workspace-layout-store";
import { getWorkspacePanelAttributes } from "@/panels/panel-instance-attributes";
import { workspaceTabTargetsEqual } from "@/workspace-tabs/identity";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

export type OpenInSidePaneSource = keyof OpenInSidePanePreferences;
export type WorkspaceTargetOpenLocation = "main" | "side";

export interface OpenWorkspaceTargetInput {
  workspaceKey: string;
  target: WorkspaceTabTarget;
  parentTabId?: string | null;
}

export interface OpenPreferredWorkspaceTargetInput extends OpenWorkspaceTargetInput {
  source: OpenInSidePaneSource;
  preferences: OpenInSidePanePreferences;
}

export interface OpenChatFileInput extends OpenWorkspaceTargetInput {
  setting: ChatFileOpenLocation;
  press?: WebLinkPressOptions;
}

interface OpenWorkspaceTargetAtLocationInput extends OpenWorkspaceTargetInput {
  location: WorkspaceTargetOpenLocation;
}

export interface OpenPreferredWorkspacePreviewInput extends OpenPreferredWorkspaceTargetInput {
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
}

/** A side pane exists only where the workspace renders split panes. */
function canOpenBeside(): boolean {
  return useWorkspaceLayoutStore.getState().layoutMode === "split-panes";
}

function resolveMainPane(input: {
  workspaceKey: string;
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
}) {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[input.workspaceKey];
  if (!layout) return null;
  const panes = collectAllPanes(layout.root);
  return (
    panes.find(
      (pane) =>
        pane.id === input.lastMainPaneId &&
        pane.id !== input.explorerSidebarPaneId &&
        pane.hidden !== true,
    ) ??
    panes.find((pane) => pane.id === DEFAULT_PANE_ID && pane.hidden !== true) ??
    panes.find((pane) => pane.id !== input.explorerSidebarPaneId && pane.hidden !== true) ??
    null
  );
}

function canReplacePreview(input: {
  workspaceKey: string;
  tabId: string;
  currentTarget: WorkspaceTabTarget;
  nextTarget: WorkspaceTabTarget;
}): boolean {
  if (input.nextTarget.kind === "working_diff") {
    return input.currentTarget.kind === "working_diff";
  }
  return (
    input.nextTarget.kind === "file" &&
    input.currentTarget.kind === "file" &&
    !getWorkspacePanelAttributes(input.workspaceKey, input.tabId).modified
  );
}

/** Opens an implicit target according to its source-specific desktop preference. */
export function openPreferredWorkspaceTarget(
  input: OpenPreferredWorkspaceTargetInput,
): string | null {
  return openWorkspaceTargetAtLocation({
    workspaceKey: input.workspaceKey,
    target: input.target,
    location: input.preferences[input.source] ? "side" : "main",
    parentTabId: input.parentTabId,
  });
}

/**
 * Where a press on a chat file opens. Command (Mac) or Ctrl flips between the card and the main
 * panel, so either is one press away whatever the setting.
 */
export function resolveChatFileOpenLocation(input: {
  setting: ChatFileOpenLocation;
  invert: boolean;
}): ChatFileOpenLocation {
  if (!input.invert) return input.setting;
  return input.setting === "card" ? "main" : "card";
}

/**
 * Opens a file pressed in chat or Markdown at the user's chat file location. Compact layouts
 * already show a file in a sheet and ignore the desktop setting.
 */
export function openChatFile({ setting, press, ...input }: OpenChatFileInput): string | null {
  const isCompact = useWorkspaceLayoutStore.getState().layoutMode === "compact";
  const location = isCompact
    ? "main"
    : resolveChatFileOpenLocation({ setting, invert: press?.invertWebLinkTarget === true });
  return location === "card"
    ? openWorkspaceTargetAsCard(input)
    : openWorkspaceTargetAtLocation({ ...input, location });
}

/**
 * Shows the target in a card over the workspace (a sheet on compact layouts). A target already
 * open as a tab is revealed there instead.
 */
export function openWorkspaceTargetAsCard(input: OpenWorkspaceTargetInput): string | null {
  if (!input.workspaceKey) return null;
  return revealWorkspaceTab(
    input.workspaceKey,
    useWorkspaceLayoutStore.getState().openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      asSheet: true,
      parentTabId: input.parentTabId ?? undefined,
    }),
  );
}

/** Opens an implicit target at the user's preferred main or side location. */
export function openWorkspaceTargetAtLocation(
  input: OpenWorkspaceTargetAtLocationInput,
): string | null {
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[input.workspaceKey];
  const shouldOpenBeside = canOpenBeside() && input.location === "side";
  const targetAlreadyExists =
    shouldOpenBeside &&
    layout &&
    findTabMatching(layout.root, (tab) => workspaceTabTargetsEqual(tab.target, input.target));
  let placement: WorkspaceTabPlacement | undefined;
  if (shouldOpenBeside && !targetAlreadyExists) {
    const paneId = store.ensureSidePane(input.workspaceKey);
    placement = paneId ? { mode: "prefer", paneId } : undefined;
  } else if (!shouldOpenBeside && layout && input.parentTabId) {
    // A target opened from a tab belongs in that tab's pane, whichever pane has focus.
    const parentPane = findPaneContainingTab(layout.root, input.parentTabId);
    placement = parentPane ? { mode: "prefer", paneId: parentPane.id } : undefined;
  }
  return revealWorkspaceTab(
    input.workspaceKey,
    store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      placement,
      parentTabId: input.parentTabId ?? undefined,
    }),
  );
}

/** Opens a tree selection while reusing an unmodified preview in its destination pane. */
export function openPreferredWorkspacePreview(
  input: OpenPreferredWorkspacePreviewInput,
): string | null {
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[input.workspaceKey];
  if (!layout) return null;
  const existing = findTabMatching(layout.root, (tab) =>
    workspaceTabTargetsEqual(tab.target, input.target),
  );
  // The sheet is already a single replaceable slot, so it needs no preview tab.
  if (
    existing ||
    selectSheetTab(store, { workspaceKey: input.workspaceKey, target: input.target }) !== null
  ) {
    return openPreferredWorkspaceTarget(input);
  }

  const mainPane = resolveMainPane({
    workspaceKey: input.workspaceKey,
    explorerSidebarPaneId: input.explorerSidebarPaneId,
    lastMainPaneId: input.lastMainPaneId,
  });
  const destinationPaneId =
    canOpenBeside() && input.preferences[input.source]
      ? store.ensureSidePane(input.workspaceKey)
      : mainPane?.id;
  if (!destinationPaneId) return null;
  const nextLayout = useWorkspaceLayoutStore.getState().layoutByWorkspace[input.workspaceKey];
  const destinationPane = nextLayout ? findPaneById(nextLayout.root, destinationPaneId) : null;
  const activeTab =
    nextLayout && destinationPane?.focusedTabId
      ? findTabById(nextLayout.root, destinationPane.focusedTabId)
      : null;
  if (
    activeTab &&
    canReplacePreview({
      workspaceKey: input.workspaceKey,
      tabId: activeTab.tabId,
      currentTarget: activeTab.target,
      nextTarget: input.target,
    })
  ) {
    return revealWorkspaceTab(
      input.workspaceKey,
      store.replaceTab(input.workspaceKey, activeTab.tabId, input.target),
    );
  }
  return revealWorkspaceTab(
    input.workspaceKey,
    store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      placement: { mode: "pane", paneId: destinationPaneId },
      parentTabId: input.parentTabId ?? activeTab?.tabId ?? undefined,
    }),
  );
}

/**
 * Explicit Open to Side: creates the side pane and places the target there. Without split panes
 * the target opens like any other.
 */
export function openWorkspaceTargetBeside(input: OpenWorkspaceTargetInput): string | null {
  if (!canOpenBeside()) {
    return openWorkspaceTargetAtLocation({ ...input, location: "main" });
  }
  const store = useWorkspaceLayoutStore.getState();
  const paneId = store.ensureSidePane(input.workspaceKey);
  return revealWorkspaceTab(
    input.workspaceKey,
    store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      placement: paneId ? { mode: "pane", paneId } : undefined,
      parentTabId: input.parentTabId ?? undefined,
    }),
  );
}
