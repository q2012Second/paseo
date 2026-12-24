import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AccessibilityActionEvent } from "react-native";
import type { SidebarRowFoldPress } from "@/components/sidebar/sidebar-group-header";
import { resolveSidebarWorkspacePrimaryLabel } from "@/components/sidebar/sidebar-workspace-title";
import { useAppSettings } from "@/hooks/use-settings";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";

/** The fold of a row with rows nested under it. */
export interface SidebarRowFold {
  folded: boolean;
  /** How many rows are below, at every level. */
  count: number;
  /** A row below waits on the user. */
  needsInput: boolean;
  /** The status a folded row shows for the rows it hides. */
  statusBucket?: SidebarStateBucket;
  onToggle: () => void;
}

/** A row's fold as a press target, and the same fold as a screen reader action. */
export function useSidebarRowFold({
  rowKey,
  title,
  fold,
}: {
  rowKey: string;
  title: string;
  fold: SidebarRowFold | undefined;
}) {
  const { t } = useTranslation();
  const foldPress = useMemo<SidebarRowFoldPress | undefined>(() => {
    if (!fold) return undefined;
    const { folded, count, needsInput, onToggle } = fold;
    const label = folded ? "sidebar.project.actions.expand" : "sidebar.project.actions.collapse";
    const labelParts = [t(label, { projectName: title }), String(count)];
    if (needsInput) labelParts.push(t("sidebar.statusBucket.needsInput"));
    return {
      rowKey,
      count,
      needsInput,
      expanded: !folded,
      accessibilityLabel: labelParts.join(", "),
      onPress: onToggle,
      testID: `sidebar-workspace-fold-${rowKey}`,
    };
  }, [fold, rowKey, t, title]);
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

export function useSidebarWorkspaceRowFold(
  workspace: SidebarWorkspaceEntry,
  fold: SidebarRowFold | undefined,
) {
  const {
    settings: { workspaceTitleSource },
  } = useAppSettings();
  const title = resolveSidebarWorkspacePrimaryLabel({ workspace, workspaceTitleSource });
  return useSidebarRowFold({ rowKey: workspace.workspaceKey, title, fold });
}
