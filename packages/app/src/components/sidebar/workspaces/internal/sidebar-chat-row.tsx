import { memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type PointerEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useWorkspaceRowPress } from "../../../../../modules/paseo-press-feedback";
import {
  getSidebarBackdropStyle,
  useSidebarSurface,
  useSidebarSurfaceStyles,
} from "@/components/sidebar-surface";
import { SidebarRowChevron } from "@/components/sidebar/sidebar-group-header";
import {
  nestedRowPaddingLeft,
  sidebarMetrics,
  SIDEBAR_CONTENT_END_INSET,
} from "@/components/sidebar/sidebar-metrics";
import { getSidebarRowBackdrop } from "@/components/sidebar/sidebar-row-backdrop";
import { WorkspaceStatusIndicator } from "@/components/sidebar/sidebar-workspace-row-content";
import { resolveSidebarChatAccessibilityLabel } from "@/components/sidebar/sidebar-workspace-title";
import { isHoverPointer } from "@/components/ui/menu/menu-pointer";
import { PressHighlight } from "@/components/ui/press-highlight";
import { resolveAgentLabel } from "@/panels/tab-labels";
import { useIsSidebarSelectionMode, useWorkspaceSelectionPress } from "@/sidebar-selection";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import type { NestedChat } from "@/utils/workspace-chats";
import { useIsSidebarRowSelected, useSidebarWorkspaceEntry } from "./model-provider";
import type { SidebarRowChat } from "./types";
import { useSidebarRowFold, type SidebarRowFold } from "./use-sidebar-row-fold";

interface SidebarChatRowProps {
  rowKey: string;
  /** How many indents the row is drawn at. */
  depth: number;
  /** Present on a row with rows nested under it. */
  fold?: SidebarRowFold;
}

/** A chat that its workspace's row does not stand for. */
export const SidebarChatRow = memo(function SidebarChatRow({
  rowChat,
  ...rowProps
}: SidebarChatRowProps & { rowChat: SidebarRowChat }) {
  const workspace = useSidebarWorkspaceEntry(rowChat.workspaceKey);
  const chat = workspace?.chats?.nested.find(({ agentId }) => agentId === rowChat.agentId);
  if (!workspace || !chat) return null;
  return <SidebarChatRowBound {...rowProps} serverId={workspace.serverId} chat={chat} />;
});

/** The row of a chat that its caller resolved. */
export const SidebarChatRowBound = memo(function SidebarChatRowBound({
  rowKey,
  serverId,
  chat,
  depth,
  fold,
}: SidebarChatRowProps & { serverId: string; chat: NestedChat }) {
  const { t } = useTranslation();
  const { agentId } = chat;
  const title = resolveAgentLabel(chat.title) ?? t("workspace.tabs.fallback.newAgent");
  // Select mode selects workspaces, and there a highlight means selected.
  const isSelectionMode = useIsSidebarSelectionMode();
  const highlighted = useIsSidebarRowSelected(rowKey) && !isSelectionMode;
  const { foldPress, accessibilityActions, onAccessibilityAction } = useSidebarRowFold({
    rowKey,
    title,
    fold,
  });

  const [isHovered, setIsHovered] = useState(false);
  const handlePointerEnter = useCallback((event: PointerEvent) => {
    if (isHoverPointer(event)) setIsHovered(true);
  }, []);
  const handlePointerLeave = useCallback((event: PointerEvent) => {
    if (isHoverPointer(event)) setIsHovered(false);
  }, []);

  const openChat = useCallback(() => {
    // As a tab: a phone would open a sheet, which has no composer.
    navigateToAgent({ serverId, agentId, asTab: true });
  }, [serverId, agentId]);
  const rowPress = useWorkspaceRowPress({ onPress: openChat, selected: highlighted });
  const { onPress, onPressIn } = useWorkspaceSelectionPress({
    workspaceKey: null,
    onNavigate: rowPress.onPress,
    onNavigatePressIn: rowPress.onPressIn,
  });

  const surface = useSidebarSurface();
  const surfaceStyles = useSidebarSurfaceStyles();
  const backdrop = getSidebarRowBackdrop({ surface, selected: highlighted, isHovered });
  const fillStyle = backdrop === surface ? undefined : getSidebarBackdropStyle(backdrop);
  const rowStyle = useMemo(
    () => [styles.row, { paddingLeft: nestedRowPaddingLeft(depth) }, fillStyle],
    [depth, fillStyle],
  );
  const accessibilityState = useMemo(() => ({ selected: highlighted }), [highlighted]);
  const statusBucket = fold?.statusBucket ?? chat.statusBucket;
  const accessibilityLabel = useMemo(
    () => resolveSidebarChatAccessibilityLabel({ title, statusBucket, t }),
    [title, statusBucket, t],
  );

  return (
    <View onPointerEnter={handlePointerEnter} onPointerLeave={handlePointerLeave}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={accessibilityState}
        aria-selected={highlighted}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        style={rowStyle}
        highlightStyle={surfaceStyles.selected}
        delayPressIn={rowPress.delayPressIn}
        onPressIn={onPressIn}
        onPress={onPress}
        testID={`sidebar-chat-row-${agentId}`}
      >
        <WorkspaceStatusIndicator statusBucket={statusBucket} />
        <Text
          style={[styles.title, isHovered && styles.titleHovered]}
          numberOfLines={1}
          testID={`sidebar-chat-title-${agentId}`}
        >
          {title}
        </Text>
        {foldPress ? <SidebarRowChevron fold={foldPress} /> : null}
        {rowPress.feedback}
      </PressHighlight>
    </View>
  );
});

// The measurements and fills of a workspace row, so both kinds read as one tree.
const styles = StyleSheet.create((theme) => {
  const metrics = sidebarMetrics(theme.fontSize.base);
  return {
    row: {
      minHeight: metrics.rowHeight,
      marginBottom: metrics.itemGap,
      paddingVertical: metrics.rowPadding,
      paddingRight: SIDEBAR_CONTENT_END_INSET,
      borderRadius: theme.borderRadius.lg,
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[2],
      userSelect: "none",
    },
    title: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.foreground,
      fontSize: theme.fontSize.base,
      fontWeight: "400",
      lineHeight: metrics.titleLine,
      opacity: 0.76,
    },
    titleHovered: {
      opacity: 1,
    },
  };
});
