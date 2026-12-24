import {
  sidebarMetrics,
  SIDEBAR_CONTENT_END_INSET,
  SIDEBAR_TRAILING_CONTROL_GAP,
  TRAILING_GLYPH_INSET,
  trailingRailMargin,
} from "@/components/sidebar/sidebar-metrics";
import { useCallback, useMemo, type ReactNode } from "react";
import {
  Text,
  View,
  type GestureResponderEvent,
  type Insets,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import Plus from "lucide-react-native/icons/plus";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ChevronUp from "lucide-react-native/icons/chevron-up";
import { useSidebarSurfaceStyles } from "@/components/sidebar-surface";
import { NeedsInputGlyph } from "@/components/sidebar/status-glyph";
import { bySizing, iconSizeFor, TOUCH_TARGET } from "@/components/ui/control-geometry";
import { DensityIcon } from "@/components/ui/density-icon";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { isWeb } from "@/constants/platform";
import { densityIconBox } from "@/styles/density";
import type { Theme } from "@/styles/theme";

const ThemedPlus = withUnistyles(Plus);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const ROW_FOLD_TOUCH_SIZE = 32;
/** None on the right, where the row's hover actions start. */
const ROW_FOLD_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 0 } as const;

/**
 * The shape both groupings share, so a project and a status group read as the same level.
 *
 * A group header starts on the same left edge as the rows under it and is told apart by being
 * shorter and by its muted, heavier name, not by an indent.
 */
export const sidebarGroupStyles = StyleSheet.create((theme) => {
  const metrics = sidebarMetrics(theme.fontSize.base);
  return {
    // Every group block ends with the same space, open or folded, so the gap between two groups,
    // and between the last group and the next section's rule, is this plus a row's own gap.
    block: {
      paddingBottom: metrics.groupPadding,
    },
    header: {
      minHeight: metrics.groupHeight,
      paddingLeft: theme.spacing[2],
      paddingRight: SIDEBAR_CONTENT_END_INSET,
      marginBottom: metrics.itemGap,
      borderRadius: theme.borderRadius.lg,
      flexDirection: "row",
      alignItems: "center",
      gap: theme.spacing[2],
      userSelect: "none",
    },
    // Between the row title's 14 and the section title's 12; there is no token at 13. The section
    // titles' muted colour, never brighter than a row title: the rows are what the list is for.
    name: {
      color: theme.colors.foregroundMuted,
      fontSize: metrics.groupFontSize,
      lineHeight: metrics.textLine,
      fontWeight: theme.fontWeight.medium,
      minWidth: 0,
      flexShrink: 1,
    },
    // Pushed past the name to the right edge, centred on the trailing glyph rail.
    chevron: {
      width: densityIconBox("sm"),
      alignItems: "center",
      marginLeft: "auto",
      marginRight: trailingRailMargin(iconSizeFor("sm")),
    },
    // The '+' and the chevron on the header's right edge.
    trailingActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: SIDEBAR_TRAILING_CONTROL_GAP,
      flexShrink: 0,
    },
    // Optical: nudge the inline chevron down 1pt so its ink midline aligns with the title's x-height.
    inlineChevron: {
      flexShrink: 0,
      transform: [{ translateY: 1 }],
    },
    // A press box around the inline chevron. The negative margin gives back the padding, so the glyph
    // keeps its place and the box grows into the gap before it, not into the title.
    inlineFoldTarget: {
      minWidth: TOUCH_TARGET / 2,
      minHeight: TOUCH_TARGET,
      paddingHorizontal: theme.spacing[1],
      marginLeft: -theme.spacing[1],
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    // The negative margin keeps the touch box to one title line, so a row with a fold is as tall as
    // one without. The z-index keeps the glyph above the scrim that fades the title on hover.
    rowFoldTarget: {
      height: bySizing({ touch: ROW_FOLD_TOUCH_SIZE, pointer: metrics.titleLine }),
      paddingHorizontal: bySizing({
        touch: (ROW_FOLD_TOUCH_SIZE - iconSizeFor("xs").touch) / 2,
        pointer: (metrics.titleLine - iconSizeFor("xs").pointer) / 2,
      }),
      margin: bySizing({ touch: (metrics.titleLine - ROW_FOLD_TOUCH_SIZE) / 2, pointer: 0 }),
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: theme.spacing[1],
      flexShrink: 0,
      zIndex: 1,
    },
    rowFoldCount: {
      color: theme.colors.foregroundMuted,
      fontSize: theme.fontSize.sm,
      lineHeight: metrics.textLine,
    },
  };
});

/**
 * The fold state inline after a section or group title: passive chrome behind the muted title.
 */
export function SidebarInlineChevron({
  collapsed,
  opens = "down",
  testID,
  fold,
}: {
  collapsed: boolean;
  opens?: "down" | "up";
  testID?: string;
  /** Makes the glyph a press target of its own that folds the group. */
  fold?: SidebarFoldPress;
}) {
  const glyph = (
    <View style={sidebarGroupStyles.inlineChevron} aria-hidden testID={testID}>
      <DensityIcon icon={chevronIcon(collapsed, opens)} size="xs" color="foregroundExtraMuted" />
    </View>
  );
  if (!fold) return glyph;
  return (
    <SidebarFoldTarget fold={fold} style={sidebarGroupStyles.inlineFoldTarget}>
      {glyph}
    </SidebarFoldTarget>
  );
}

/**
 * The fold state on a group header's right edge, always shown: it is what tells a group header
 * from a row. Down while the group is open, right while it is folded.
 */
export function SidebarGroupChevron({
  collapsed,
  hidden = false,
  opens = "down",
  color = "foregroundMuted",
  testID = "sidebar-group-chevron",
  fold,
}: {
  collapsed: boolean;
  /** Where the group's rows appear when it opens: open, the chevron points at them. */
  opens?: "down" | "up";
  /** Keeps the slot, without a glyph, for a header that has nothing to fold. */
  hidden?: boolean;
  color?: "foregroundMuted" | "foreground";
  testID?: string;
  /** Makes the slot a press target of its own that folds the group. */
  fold?: SidebarFoldPress;
}) {
  if (hidden) return <View style={sidebarGroupStyles.chevron} />;
  const glyph = <DensityIcon icon={chevronIcon(collapsed, opens)} size="sm" color={color} />;
  if (fold) {
    return (
      <SidebarFoldTarget fold={fold} style={sidebarGroupStyles.chevron}>
        <View pointerEvents="none" aria-hidden testID={testID}>
          {glyph}
        </View>
      </SidebarFoldTarget>
    );
  }
  return (
    <View style={sidebarGroupStyles.chevron} pointerEvents="none" aria-hidden testID={testID}>
      {glyph}
    </View>
  );
}

/**
 * The fold of a row over the rows nested under it, on the row's title line: the arrow, a mark while
 * a row below waits on the user, and how many rows are below.
 */
export function SidebarRowChevron({ fold }: { fold: SidebarRowFoldPress }) {
  return (
    <SidebarFoldTarget
      fold={fold}
      style={sidebarGroupStyles.rowFoldTarget}
      hitSlop={ROW_FOLD_HIT_SLOP}
    >
      <View pointerEvents="none" aria-hidden>
        <DensityIcon icon={chevronIcon(!fold.expanded, "down")} size="xs" color="foregroundMuted" />
      </View>
      {fold.needsInput ? (
        <View pointerEvents="none" aria-hidden testID={`sidebar-fold-needs-input-${fold.rowKey}`}>
          <NeedsInputGlyph />
        </View>
      ) : null}
      <Text
        style={sidebarGroupStyles.rowFoldCount}
        aria-hidden
        testID={`sidebar-fold-count-${fold.rowKey}`}
      >
        {fold.count}
      </Text>
    </SidebarFoldTarget>
  );
}

export interface SidebarFoldPress {
  expanded: boolean;
  accessibilityLabel: string;
  onPress: () => void;
  testID: string;
}

export interface SidebarRowFoldPress extends SidebarFoldPress {
  rowKey: string;
  /** How many rows are below, at every level. */
  count: number;
  /** A row below waits on the user. */
  needsInput: boolean;
}

interface FoldKeyEvent {
  key: string;
  repeat: boolean;
  preventDefault: () => void;
}

function foldWebProps(onPress: () => void) {
  if (!isWeb) return undefined;
  return {
    // The drag handle around the row lifts it for the same keys.
    dataSet: { dndIgnore: "true" },
    onKeyDown: (event: FoldKeyEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      // The row or header around the fold is a <button>, which the browser clicks for a key in it.
      event.preventDefault();
      // React Native Web's Pressable presses for Enter here, but for Space only with a button role.
      if (event.key === " " && !event.repeat) onPress();
    },
  };
}

/**
 * A header's own fold press, around its chevron. It keeps folding when the rest of the header does
 * something else, such as a plugin's claim on the title.
 */
function SidebarFoldTarget({
  fold,
  style,
  hitSlop,
  children,
}: {
  fold: SidebarFoldPress;
  style?: StyleProp<ViewStyle>;
  hitSlop?: Insets;
  children: ReactNode;
}) {
  const { expanded, accessibilityLabel, onPress, testID } = fold;
  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      // The header behind it presses on its own.
      event.stopPropagation();
      onPress();
    },
    [onPress],
  );
  const webProps = useMemo(() => foldWebProps(onPress), [onPress]);
  return (
    <PressHighlight
      {...webProps}
      style={style}
      hitSlop={hitSlop}
      accessibilityRole={isWeb ? undefined : "button"}
      accessibilityLabel={accessibilityLabel}
      aria-expanded={expanded}
      onPress={handlePress}
      testID={testID}
    >
      {children}
    </PressHighlight>
  );
}

function chevronIcon(collapsed: boolean, opens: "down" | "up") {
  if (collapsed) return ChevronRight;
  return opens === "up" ? ChevronUp : ChevronDown;
}

/**
 * The '+' on a group header that starts a new workspace in that group. Hidden until the header is
 * hovered, unless the pointer cannot hover; its slot is kept so the chevron does not move.
 */
export function SidebarGroupNewWorkspaceButton({
  accessibilityLabel,
  onPress,
  visible,
  testID,
}: {
  accessibilityLabel: string;
  onPress: () => void;
  visible: boolean;
  testID: string;
}) {
  const { t } = useTranslation();
  const surfaceStyles = useSidebarSurfaceStyles();
  const pressableStyle = useCallback(
    () => [newWorkspaceStyles.button, !visible && newWorkspaceStyles.hidden],
    [visible],
  );
  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      // The header behind it folds the group.
      event.stopPropagation();
      onPress();
    },
    [onPress],
  );

  return (
    <View style={newWorkspaceStyles.slot} pointerEvents={visible ? "auto" : "none"}>
      <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
        <TooltipTrigger asChild disabled={!visible}>
          <PressHighlight
            style={pressableStyle}
            onPress={handlePress}
            accessibilityRole={isWeb ? undefined : "button"}
            accessibilityLabel={accessibilityLabel}
            testID={testID}
          >
            {({ hovered, pressed }) => (
              <View
                style={[
                  newWorkspaceStyles.visual,
                  (Boolean(hovered) || pressed) && surfaceStyles.hover,
                ]}
              >
                <ThemedPlus
                  size={15}
                  uniProps={
                    hovered || pressed ? foregroundColorMapping : foregroundMutedColorMapping
                  }
                />
              </View>
            )}
          </PressHighlight>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="center" offset={8}>
          <View style={newWorkspaceStyles.tooltipRow}>
            <Text style={newWorkspaceStyles.tooltipText}>
              {t("sidebar.workspace.actions.newWorkspace")}
            </Text>
          </View>
        </TooltipContent>
      </Tooltip>
    </View>
  );
}

const newWorkspaceStyles = StyleSheet.create((theme) => ({
  slot: {
    width: bySizing({ touch: TOUCH_TARGET, pointer: 24 }),
    height: bySizing({ touch: TOUCH_TARGET, pointer: 24 }),
    marginRight: bySizing({ touch: TRAILING_GLYPH_INSET - TOUCH_TARGET / 2, pointer: 0 }),
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  button: {
    width: bySizing({ touch: TOUCH_TARGET, pointer: 24 }),
    height: bySizing({ touch: TOUCH_TARGET, pointer: 24 }),
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  visual: {
    width: bySizing({ touch: 28, pointer: 24 }),
    height: bySizing({ touch: 28, pointer: 24 }),
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  hidden: {
    opacity: 0,
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  tooltipText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
}));
