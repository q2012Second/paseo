import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AccessibilityActionEvent } from "react-native";
import type { SidebarFoldPress } from "@/components/sidebar/sidebar-group-header";
import { resolveSidebarWorkspacePrimaryLabel } from "@/components/sidebar/sidebar-workspace-title";
import { useAppSettings } from "@/hooks/use-settings";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";

/** The fold of a row with rows nested under it. */
export interface SidebarRowFold {
  folded: boolean;
  /** The status a folded row shows for the rows it hides. */
  statusBucket?: SidebarStateBucket;
  onToggle: () => void;
}

/** A row's fold as a press target, and the same fold as a screen reader action. */
export function useSidebarWorkspaceRowFold(
  workspace: SidebarWorkspaceEntry,
  fold: SidebarRowFold | undefined,
) {
  const { t } = useTranslation();
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
  const { workspaceKey } = workspace;
  const title = resolveSidebarWorkspacePrimaryLabel({ workspace, workspaceTitleSource });
  const foldPress = useMemo<SidebarFoldPress | undefined>(() => {
    if (!fold) return undefined;
    const label = fold.folded
      ? "sidebar.project.actions.expand"
      : "sidebar.project.actions.collapse";
    return {
      expanded: !fold.folded,
      accessibilityLabel: t(label, { projectName: title }),
      onPress: fold.onToggle,
      testID: `sidebar-workspace-fold-${workspaceKey}`,
    };
  }, [fold, t, title, workspaceKey]);
  // A screen reader on the row reaches only the row's actions, not the fold target inside it.
  const accessibilityActions = useMemo(
    () => (foldPress ? [{ name: "fold", label: foldPress.accessibilityLabel }] : undefined),
    [foldPress],
  );
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "fold") foldPress?.onPress();
    },
    [foldPress],
  );
  return {
    foldPress,
    accessibilityActions,
    onAccessibilityAction: foldPress ? onAccessibilityAction : undefined,
  };
}
