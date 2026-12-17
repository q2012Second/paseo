import { useIsFocused } from "expo-router/react-navigation";
import { useCallback } from "react";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import {
  SheetPane,
  useSheetPaneBridge,
  useSheetPaneHost,
  useSheetPaneHostIfAny,
  useSheetPaneTitle,
} from "@/screens/workspace/sheet-pane";
import { useWorkspaceLayoutStore, type SheetTab } from "@/stores/workspace-layout-store";
import { openWorkspaceTargetBeside } from "@/workspace-tabs/open-beside";

export interface SheetCardsProps {
  /** The workspace's ordinary tab close, including its unsaved-changes guard. */
  onCloseTab: (tabId: string) => Promise<void>;
}

interface SheetCardProps extends SheetCardsProps {
  sheet: SheetTab;
}

/**
 * The workspace's sheet tabs on a wide layout: the top one as a card over the workspace. Cards
 * below it would only be hidden, so they wait in the store and show again when the top one closes.
 */
export function SheetCards({ onCloseTab }: SheetCardsProps) {
  const host = useSheetPaneHostIfAny();
  return host ? <WorkspaceSheetCards onCloseTab={onCloseTab} /> : null;
}

function WorkspaceSheetCards({ onCloseTab }: SheetCardsProps) {
  const { workspaceKey } = useSheetPaneHost();
  const top = useWorkspaceLayoutStore((state) => state.sheetsByWorkspace[workspaceKey]?.at(-1));
  return top ? (
    <SheetCard
      // Keyed by tab id and kind, so the registration and its descriptor hook stay fixed.
      key={`${top.tab.tabId}:${top.tab.target.kind}`}
      sheet={top}
      onCloseTab={onCloseTab}
    />
  ) : null;
}

/**
 * Hidden workspaces stay mounted in the deck and under Settings. A card opened there shows when
 * its workspace does; hiding the workspace only hides the card, which stays mounted
 * (`closeWhenPanelHides={false}`), so its editor keeps unsaved work.
 */
function SheetCard({ sheet, onCloseTab }: SheetCardProps) {
  const { isWorkspaceFocused, workspaceKey } = useSheetPaneHost();
  const isScreenFocused = useIsFocused();
  const contextBridge = useSheetPaneBridge();
  const { title } = useSheetPaneTitle(sheet);
  const canOpenBeside = useWorkspaceLayoutStore((state) => state.layoutMode === "split-panes");
  const { tabId } = sheet.tab;

  // Escape, the backdrop and the header's Close all run the guarded close; a declined
  // unsaved-changes prompt leaves the card open.
  const close = useCallback(() => {
    void onCloseTab(tabId);
  }, [onCloseTab, tabId]);

  const openBeside = useCallback(async () => {
    await onCloseTab(tabId);
    const stillOpen = useWorkspaceLayoutStore
      .getState()
      .sheetsByWorkspace[workspaceKey]?.some((open) => open.tab.tabId === tabId);
    if (stillOpen) return;
    openWorkspaceTargetBeside({
      workspaceKey,
      target: sheet.tab.target,
      parentTabId: sheet.parentTabId,
    });
  }, [onCloseTab, sheet, tabId, workspaceKey]);
  const handleOpenBeside = useCallback(() => void openBeside(), [openBeside]);

  return (
    <AdaptiveModalSheet
      visible={isWorkspaceFocused && isScreenFocused}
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
        onClose={close}
        isTop
        draggable={false}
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
