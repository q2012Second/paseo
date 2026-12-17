import { useIsFocused } from "expo-router/react-navigation";
import { useCallback } from "react";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { RetainedPanelActivity } from "@/components/retained-panel";
import {
  SheetPane,
  useSheetPaneBridge,
  useSheetPaneHost,
  useSheetPaneTitle,
} from "@/screens/workspace/sheet-pane";
import { useTabPanelRevision } from "@/screens/workspace/workspace-pane-content";
import { useWorkspaceLayoutStore, type SheetTab } from "@/stores/workspace-layout-store";
import { isSheetTabModified } from "@/workspace-tabs/compact-sheet";
import { openWorkspaceTargetBeside } from "@/workspace-tabs/open-beside";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";

/**
 * The workspace's sheet tabs on a wide layout: the top one as a card over the workspace. Cards
 * below it stay mounted but hidden, so an editor keeps its unsaved work until the top one closes.
 */
export function SheetCards() {
  const { key: workspaceKey } = useWorkspaceRef();
  const sheets = useWorkspaceLayoutStore((state) => state.sheetsByWorkspace[workspaceKey]);
  return sheets?.map((sheet, index) => {
    const isTop = index === sheets.length - 1;
    return (
      // Keyed by tab id and kind, so the registration and its descriptor hook stay fixed.
      // Inactive when covered, so that the panel opens no dialog over the top card.
      <RetainedPanelActivity
        key={`${sheet.tab.tabId}:${sheet.tab.target.kind}`}
        active={isTop}
        keepsContent
      >
        <SheetCard sheet={sheet} isTop={isTop} />
      </RetainedPanelActivity>
    );
  });
}

/**
 * Hidden workspaces stay mounted in the deck and under Settings. A card opened there shows when
 * its workspace does; hiding the workspace only hides the card, which stays mounted
 * (`closeWhenPanelHides={false}`), so its editor keeps unsaved work.
 */
function SheetCard({ sheet, isTop }: { sheet: SheetTab; isTop: boolean }) {
  const { isWorkspaceFocused } = useSheetPaneHost();
  const { key: workspaceKey } = useWorkspaceRef();
  const { commands } = useWorkspaceScreenModel();
  const isScreenFocused = useIsFocused();
  const contextBridge = useSheetPaneBridge();
  const { title } = useSheetPaneTitle(sheet);
  const canOpenBeside = useWorkspaceLayoutStore((state) => state.layoutMode === "split-panes");
  const { tabId } = sheet.tab;
  const panelRevision = useTabPanelRevision(workspaceKey, tabId);

  // Escape, the backdrop and the header's Close all run the guarded close; a declined
  // unsaved-changes prompt leaves the card open.
  const close = useCallback(() => {
    void commands.tabs.close(tabId);
  }, [commands, tabId]);

  const closeConfirmed = useCallback(async () => {
    await commands.tabs.close(tabId);
    const sheets = useWorkspaceLayoutStore.getState().sheetsByWorkspace[workspaceKey];
    return !sheets?.some((open) => open.tab.tabId === tabId);
  }, [commands, tabId, workspaceKey]);

  const openBeside = useCallback(async () => {
    if (!(await closeConfirmed())) return;
    openWorkspaceTargetBeside({
      workspaceKey,
      target: sheet.tab.target,
      parentTabId: sheet.parentTabId,
    });
  }, [closeConfirmed, sheet, workspaceKey]);
  const handleOpenBeside = useCallback(() => void openBeside(), [openBeside]);

  // The move remounts the panel, which drops the edits that autosave cannot write.
  const openAsTab = useCallback(async () => {
    if (isSheetTabModified(workspaceKey, tabId) && !(await closeConfirmed())) return;
    useWorkspaceLayoutStore.getState().openTabInFront(workspaceKey, sheet);
  }, [closeConfirmed, sheet, tabId, workspaceKey]);
  const handleOpenAsTab = useCallback(() => void openAsTab(), [openAsTab]);

  return (
    <AdaptiveModalSheet
      visible={isTop && isWorkspaceFocused && isScreenFocused}
      onClose={close}
      closeWhenPanelHides={false}
      accessibilityLabel={title}
      scrollable={false}
      desktopHeight="85%"
      desktopMaxWidth={960}
      showCloseButton={false}
      contentStyle={styles.content}
      contextBridge={contextBridge}
      testID="sheet-card"
    >
      <SheetPane
        sheet={sheet}
        panelRevision={panelRevision}
        onClose={close}
        isTop={isTop}
        draggable={false}
        onOpenAsTab={handleOpenAsTab}
        onOpenBeside={canOpenBeside ? handleOpenBeside : undefined}
      />
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create({
  // The pane draws its own header and insets.
  content: {
    padding: 0,
    gap: 0,
  },
});
