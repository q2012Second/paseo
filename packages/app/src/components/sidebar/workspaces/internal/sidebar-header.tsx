import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { router, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { Text, View, type AccessibilityActionEvent, type PointerEvent } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import CircleAlert from "lucide-react-native/icons/circle-alert";
import CircleCheck from "lucide-react-native/icons/circle-check";
import CircleX from "lucide-react-native/icons/circle-x";
import ExternalLink from "lucide-react-native/icons/external-link";
import Settings from "lucide-react-native/icons/settings";
import Trash2 from "lucide-react-native/icons/trash";
import { NoProjectFolderIcon } from "@/components/icons/no-project-folder-icon";
import { PieCircleIcon } from "@/components/icons/pie-circle-icon";
import {
  SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE,
  SidebarDisplayPreferencesMenu,
} from "@/components/sidebar/display-preferences/menu";
import { ProjectLeadingVisual } from "@/components/sidebar/project-leading-visual";
import {
  SidebarGroupChevron,
  SidebarGroupNewWorkspaceButton,
  SidebarInlineChevron,
  sidebarGroupStyles,
  type SidebarFoldPress,
} from "@/components/sidebar/sidebar-group-header";
import { sectionActionSlot, trailingRailMargin } from "@/components/sidebar/sidebar-metrics";
import {
  getSidebarBackdropStyle,
  useSidebarSurface,
  useSidebarSurfaceStyles,
} from "@/components/sidebar-surface";
import { getSidebarRowBackdrop } from "@/components/sidebar/sidebar-row-backdrop";
import { SidebarSectionHeader } from "@/components/sidebar/sidebar-section-header";
import { WaitingRingIcon } from "@/components/status-ring/waiting";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { controlSizingForLayout, iconSizeFor } from "@/components/ui/control-geometry";
import { DensityIcon } from "@/components/ui/density-icon";
import { isHoverPointer } from "@/components/ui/menu/menu-pointer";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { getIsElectron, isWeb as platformIsWeb } from "@/constants/platform";
import { useToast } from "@/contexts/toast-context";
import { DragHandle } from "@/dnd";
import { getDesktopHost } from "@/desktop/host";
import { useRevealsWithoutHover } from "@/hooks/hover-reveal";
import type { StatusBucket } from "@/hooks/sidebar-status-view-model";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import {
  PluginProjectHeaderItems,
  useProjectHeaderItems,
  type ClaimItem,
  type ProjectHeaderItemTarget,
} from "@/plugins/project-header-items";
import { useRemoveProject } from "@/projects/use-remove-project";
import { densityIconBox, densityIconProps } from "@/styles/density";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import type { Theme } from "@/styles/theme";
import { buildNewWorkspaceRoute, buildProjectSettingsRoute } from "@/utils/host-routes";
import { resolveProjectCreateHost } from "@/utils/sidebar-project-row-model";
import { getStatusDotColor } from "@/utils/status-dot-color";
import { OpenInFileManagerMenuItem } from "@/workspace/open-in-file-manager/menu-item";
import { useSidebarModelStores } from "./model-provider";
import { resolveNoProjectCreateServerId } from "./projection";
import { useSidebarDragPressGuard } from "./sidebar-drag-sequence";
import type { CreateTarget, Fold, Header, Mark, ProjectHeaderMenu } from "./types";

const ThemedExternalLink = withUnistyles(ExternalLink);
const ThemedTrash2 = withUnistyles(Trash2);
const ThemedSettings = withUnistyles(Settings);
const ThemedCircleAlert = withUnistyles(CircleAlert);
const ThemedCircleCheck = withUnistyles(CircleCheck);
const ThemedWaitingRingIcon = withUnistyles(WaitingRingIcon);
const ThemedHalfCircle = withUnistyles(function HalfCircle(props: { size: number; color: string }) {
  return <PieCircleIcon {...props} fraction={0.5} />;
});
const ThemedCircleX = withUnistyles(CircleX);

const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});
const mutedGroupIconProps = densityIconProps("sm", (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const needsInputGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "needs_input" }) ?? undefined,
}));
const failedGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "failed" }) ?? undefined,
}));
const attentionGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "attention" }) ?? undefined,
}));
const runningGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "running" }) ?? undefined,
}));
const waitingGroupIconProps = densityIconProps("sm", (theme) => ({
  color: getStatusDotColor({ theme, bucket: "waiting" }) ?? undefined,
}));

const trash2LeadingIcon = <ThemedTrash2 size={14} uniProps={foregroundMutedColorMapping} />;
const settingsLeadingIcon = <ThemedSettings size={14} uniProps={foregroundMutedColorMapping} />;
const openInNewWindowLeadingIcon = (
  <ThemedExternalLink size={14} uniProps={foregroundMutedColorMapping} />
);

function DisplayMenuAction() {
  const { t } = useTranslation();
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <View style={styles.displayMenuRailSlot}>
          <SidebarDisplayPreferencesMenu />
        </View>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="center" offset={8}>
        <Text style={styles.tooltipText}>{t("sidebar.display.trigger")}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

// One element for every render, so SidebarSectionHeader's `actions` prop keeps its identity.
const displayMenuAction = <DisplayMenuAction />;

function navigateToCreateTarget(
  target: CreateTarget,
  activeServerId: string | null,
  onBeforeCreateNavigate?: () => void,
): void {
  onBeforeCreateNavigate?.();
  if (target.kind === "inProject") {
    const host = resolveProjectCreateHost(target, activeServerId);
    router.navigate(
      buildNewWorkspaceRoute({
        serverId: host.serverId,
        sourceDirectory: host.iconWorkingDir,
        displayName: target.displayName,
        projectId: host.projectId,
      }) as Href,
    );
    return;
  }
  const serverId = resolveNoProjectCreateServerId(target, activeServerId);
  router.navigate(buildNewWorkspaceRoute({ serverId, noProject: true }) as Href);
}

/** What a press on a group's name does in place of the fold. */
export interface SidebarHeaderNamePress {
  label: string;
  onPress: () => void;
}

/** What a plugin sidebar view adds to a group header. The list sets none of it. */
interface GroupHeaderAdditions {
  /** Drawn before the header's own actions. */
  accessory?: ReactNode;
  /** Gives way to the claim of a project header item. */
  namePress?: SidebarHeaderNamePress;
}

export interface SidebarHeaderProps extends GroupHeaderAdditions {
  header: Header;
  peek?: boolean;
  onToggleFold: (fold: Fold) => void;
  onExpand?: () => void;
  onBeforeCreateNavigate?: () => void;
  draggable?: boolean;
  isDragging?: boolean;
}

/**
 * Generic header renderer for both section-level and group-level sidebar headers.
 * Switches solely on `header.level`, `header.mark`, `header.chevron`, `header.create`,
 * `header.displayMenu`, and `header.menu`.
 */
export const SidebarHeader = memo(function SidebarHeader({
  header,
  peek = false,
  onToggleFold,
  onExpand,
  onBeforeCreateNavigate,
  draggable = false,
  isDragging = false,
  accessory,
  namePress,
}: SidebarHeaderProps) {
  if (header.level === "section") {
    return <SectionLevelHeader header={header} peek={peek} onToggleFold={onToggleFold} />;
  }
  return (
    <GroupLevelHeader
      header={header}
      onToggleFold={onToggleFold}
      onExpand={onExpand}
      onBeforeCreateNavigate={onBeforeCreateNavigate}
      draggable={draggable}
      isDragging={isDragging}
      accessory={accessory}
      namePress={namePress}
    />
  );
});

function SectionLevelHeader({
  header,
  peek,
  onToggleFold,
}: {
  header: Header;
  peek: boolean;
  onToggleFold: (fold: Fold) => void;
}) {
  const isCompact = useIsCompactFormFactor();
  const handleToggle = useCallback(() => {
    onToggleFold(header.fold);
  }, [header.fold, onToggleFold]);

  return (
    <SidebarSectionHeader
      title={header.title}
      collapsed={header.collapsed}
      onToggle={handleToggle}
      ruled={header.ruled ?? true}
      showRule={header.showRule ?? true}
      peek={peek}
      chevron={header.chevron === "trailing" ? "trailing" : "afterTitle"}
      actions={header.displayMenu && !isCompact ? displayMenuAction : undefined}
      testID={header.testID}
    />
  );
}

function GroupLevelHeader({
  header,
  onToggleFold,
  onExpand,
  onBeforeCreateNavigate,
  draggable,
  isDragging,
  accessory,
  namePress,
}: GroupHeaderAdditions & {
  header: Header;
  onToggleFold: (fold: Fold) => void;
  onExpand?: () => void;
  onBeforeCreateNavigate?: () => void;
  draggable: boolean;
  isDragging: boolean;
}) {
  if (header.menu) {
    return (
      <GroupHeaderWithMenu
        header={header}
        menu={header.menu}
        onToggleFold={onToggleFold}
        onExpand={onExpand}
        onBeforeCreateNavigate={onBeforeCreateNavigate}
        draggable={draggable}
        isDragging={isDragging}
        accessory={accessory}
        namePress={namePress}
      />
    );
  }
  return (
    <PlainGroupHeader
      header={header}
      onToggleFold={onToggleFold}
      onExpand={onExpand}
      onBeforeCreateNavigate={onBeforeCreateNavigate}
      draggable={draggable}
      isDragging={isDragging}
      accessory={accessory}
      namePress={namePress}
    />
  );
}

function resolveProjectLocalPath(menu: ProjectHeaderMenu, localServerId: string | null): string {
  if (!localServerId) return "";
  return menu.hosts.find((host) => host.serverId === localServerId)?.iconWorkingDir.trim() ?? "";
}

/** A project header's plugin items, and the chevron's own fold target beside them. */
interface ProjectHeaderExtras {
  headerItems: readonly ProjectHeaderItemTarget[];
  claimHeaderItem: ClaimItem;
  displayName: string;
  fold: SidebarFoldPress;
}

/** The press on a header's name: `press` when the header has one, else the fold. */
function useHeaderNamePress({
  press,
  expanded,
  foldLabel,
  onFold,
  onBeforeCreateNavigate,
}: {
  press: SidebarHeaderNamePress | null | undefined;
  expanded: boolean;
  foldLabel: string;
  onFold: () => void;
  onBeforeCreateNavigate?: () => void;
}) {
  const pressName = press?.onPress;
  const onNamePress = useCallback(() => {
    if (!pressName) {
      onFold();
      return;
    }
    // It opens something, like the "+" does, so a compact sidebar overlay closes first.
    onBeforeCreateNavigate?.();
    pressName();
  }, [pressName, onBeforeCreateNavigate, onFold]);
  // A screen reader on the row reaches only the row's actions, not the fold target inside it.
  const accessibilityActions = useMemo(
    () => (pressName ? [{ name: "activate" }, { name: "fold", label: foldLabel }] : undefined),
    [pressName, foldLabel],
  );
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "activate") onNamePress();
      if (event.nativeEvent.actionName === "fold") onFold();
    },
    [onFold, onNamePress],
  );
  return {
    // The row's press is no longer the fold then, so it does not report it.
    rowExpanded: press ? undefined : expanded,
    rowLabel: press?.label,
    accessibilityActions,
    onAccessibilityAction: accessibilityActions ? onAccessibilityAction : undefined,
    onNamePress,
  };
}

/**
 * What plugin items add to a project header: their items, the name press one of them may have
 * taken over, and the chevron's own fold target that keeps folding either way.
 */
function useProjectHeaderActions({
  menu,
  expanded,
  onFold,
  onBeforeCreateNavigate,
  namePress,
}: {
  menu: ProjectHeaderMenu;
  expanded: boolean;
  onFold: () => void;
  onBeforeCreateNavigate?: () => void;
  namePress?: SidebarHeaderNamePress;
}) {
  const { t } = useTranslation();
  const { hosts, projectName: displayName, viewKey } = menu;
  const { targets, nameClaim, claimItem } = useProjectHeaderItems(hosts);
  const extras = useMemo<ProjectHeaderExtras>(() => {
    const label = expanded ? "sidebar.project.actions.collapse" : "sidebar.project.actions.expand";
    return {
      headerItems: targets,
      claimHeaderItem: claimItem,
      displayName,
      fold: {
        expanded,
        accessibilityLabel: t(label, { projectName: displayName }),
        onPress: onFold,
        testID: `sidebar-project-fold-${viewKey}`,
      },
    };
  }, [claimItem, displayName, expanded, onFold, t, targets, viewKey]);
  const name = useHeaderNamePress({
    press: nameClaim ?? namePress,
    expanded,
    foldLabel: extras.fold.accessibilityLabel,
    onFold,
    onBeforeCreateNavigate,
  });
  return { extras, ...name };
}

function GroupHeaderWithMenu({
  header,
  menu,
  onToggleFold,
  onExpand,
  onBeforeCreateNavigate,
  draggable,
  isDragging,
  accessory,
  namePress,
}: GroupHeaderAdditions & {
  header: Header;
  menu: ProjectHeaderMenu;
  onToggleFold: (fold: Fold) => void;
  onExpand?: () => void;
  onBeforeCreateNavigate?: () => void;
  draggable: boolean;
  isDragging: boolean;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [isHighlighted, setIsHighlighted] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const sidebarSurface = useSidebarSurface();
  const surfaceStyles = useSidebarSurfaceStyles();
  const localDaemonServerId = useLocalDaemonServerId();
  const projectPath = resolveProjectLocalPath(menu, localDaemonServerId);
  const settingsTarget = menu.hosts[0] ?? null;
  const { isRemoving, removeProject } = useRemoveProject({
    displayName: menu.projectName,
    hosts: menu.hosts,
  });

  const { onPressIn: handlePressIn, consumeDidDrag } = useSidebarDragPressGuard(isDragging);

  const handleFold = useCallback(() => {
    if (header.collapsed) onExpand?.();
    onToggleFold(header.fold);
  }, [header.collapsed, header.fold, onExpand, onToggleFold]);
  const {
    extras,
    rowExpanded,
    rowLabel,
    accessibilityActions,
    onAccessibilityAction,
    onNamePress,
  } = useProjectHeaderActions({
    menu,
    expanded: !header.collapsed,
    onFold: handleFold,
    onBeforeCreateNavigate,
    namePress,
  });
  const handlePress = useCallback(() => {
    if (consumeDidDrag()) return;
    onNamePress();
  }, [consumeDidDrag, onNamePress]);

  const handlePointerEnter = useCallback(
    (event: PointerEvent) => {
      if (!isHoverPointer(event)) return;
      if (!contextMenuOpen) setIsHovered(true);
    },
    [contextMenuOpen],
  );
  const handlePointerLeave = useCallback((event: PointerEvent) => {
    if (!isHoverPointer(event)) return;
    setIsHovered(false);
  }, []);
  const handleContextMenuOpenChange = useCallback((open: boolean) => {
    setContextMenuOpen(open);
    if (open) setIsHovered(false);
  }, []);

  const restingBackdrop = getSidebarRowBackdrop({
    surface: sidebarSurface,
    isDragging,
    selected: false,
    isHovered,
  });
  const backdrop = getSidebarRowBackdrop({
    surface: sidebarSurface,
    isDragging,
    isHighlighted,
    selected: false,
    isHovered,
  });
  const fillStyle =
    restingBackdrop === sidebarSurface ? undefined : getSidebarBackdropStyle(restingBackdrop);
  const rowStyle = useMemo(
    () => [
      sidebarGroupStyles.header,
      styles.groupHeaderWithMenu,
      isDragging && styles.groupHeaderDragging,
      fillStyle,
    ],
    [fillStyle, isDragging],
  );

  const headerTrigger = (
    <View onPointerEnter={handlePointerEnter} onPointerLeave={handlePointerLeave}>
      <ContextMenuTrigger
        enabledOnMobile={false}
        accessibilityRole="button"
        aria-expanded={rowExpanded}
        accessibilityLabel={rowLabel}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        style={rowStyle}
        highlightStyle={surfaceStyles.selected}
        onHighlightChange={setIsHighlighted}
        onPressIn={handlePressIn}
        onPress={handlePress}
        testID={header.testID}
      >
        <GroupHeaderBody
          header={header}
          isHovered={isHovered}
          backdrop={backdrop}
          isArchiving={isRemoving}
          onBeforeCreateNavigate={onBeforeCreateNavigate}
          extras={extras}
          accessory={accessory}
        />
      </ContextMenuTrigger>
    </View>
  );

  return (
    <ContextMenu
      enabledOnMobile={false}
      open={contextMenuOpen}
      onOpenChange={handleContextMenuOpenChange}
    >
      {draggable ? <DragHandle variant="container">{headerTrigger}</DragHandle> : headerTrigger}
      <ContextMenuContent
        align="start"
        width={220}
        testID={`sidebar-project-context-menu-${menu.viewKey}`}
      >
        <ProjectMenuItems
          projectViewKey={menu.viewKey}
          settingsTarget={settingsTarget}
          projectPath={projectPath}
          onRemoveProject={removeProject}
          removeProjectStatus={isRemoving ? "pending" : "idle"}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function PlainGroupHeader({
  header,
  onToggleFold,
  onExpand,
  onBeforeCreateNavigate,
  draggable,
  isDragging,
  accessory,
  namePress,
}: GroupHeaderAdditions & {
  header: Header;
  onToggleFold: (fold: Fold) => void;
  onExpand?: () => void;
  onBeforeCreateNavigate?: () => void;
  draggable: boolean;
  isDragging: boolean;
}) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [isHighlighted, setIsHighlighted] = useState(false);
  const sidebarSurface = useSidebarSurface();
  const surfaceStyles = useSidebarSurfaceStyles();

  const { onPressIn: handlePressIn, consumeDidDrag } = useSidebarDragPressGuard(isDragging);

  const handleFold = useCallback(() => {
    if (header.collapsed) onExpand?.();
    onToggleFold(header.fold);
  }, [header.collapsed, header.fold, onExpand, onToggleFold]);
  const foldLabel = t(
    header.collapsed ? "sidebar.project.actions.expand" : "sidebar.project.actions.collapse",
    { projectName: header.title },
  );
  const { rowExpanded, rowLabel, accessibilityActions, onAccessibilityAction, onNamePress } =
    useHeaderNamePress({
      press: namePress,
      expanded: !header.collapsed,
      foldLabel,
      onFold: handleFold,
      onBeforeCreateNavigate,
    });
  const hasNamePress = namePress !== undefined;
  // Without a name press the whole header folds, and the chevron only shows the state.
  const fold = useMemo<SidebarFoldPress | undefined>(
    () =>
      hasNamePress
        ? {
            expanded: !header.collapsed,
            accessibilityLabel: foldLabel,
            onPress: handleFold,
            testID: `${header.testID}-fold`,
          }
        : undefined,
    [foldLabel, handleFold, hasNamePress, header.collapsed, header.testID],
  );
  const handlePress = useCallback(() => {
    if (consumeDidDrag()) return;
    onNamePress();
  }, [consumeDidDrag, onNamePress]);

  const handlePointerEnter = useCallback((event: PointerEvent) => {
    if (isHoverPointer(event)) setIsHovered(true);
  }, []);
  const handlePointerLeave = useCallback((event: PointerEvent) => {
    if (isHoverPointer(event)) setIsHovered(false);
  }, []);

  const restingBackdrop = getSidebarRowBackdrop({
    surface: sidebarSurface,
    isDragging,
    selected: false,
    isHovered,
  });
  const backdrop = getSidebarRowBackdrop({
    surface: sidebarSurface,
    isDragging,
    isHighlighted,
    selected: false,
    isHovered,
  });
  const fillStyle =
    restingBackdrop === sidebarSurface ? undefined : getSidebarBackdropStyle(restingBackdrop);
  const rowStyle = useMemo(
    () => [sidebarGroupStyles.header, isDragging && styles.groupHeaderDragging, fillStyle],
    [fillStyle, isDragging],
  );
  const hasExplicitLabel = header.label !== header.title;
  const accessibilityState = useMemo(
    () => (hasExplicitLabel ? { expanded: !header.collapsed } : undefined),
    [hasExplicitLabel, header.collapsed],
  );

  const headerButton = (
    <View onPointerEnter={handlePointerEnter} onPointerLeave={handlePointerLeave}>
      <PressHighlight
        accessibilityRole={hasExplicitLabel && platformIsWeb ? undefined : "button"}
        accessibilityLabel={rowLabel ?? (hasExplicitLabel ? header.label : undefined)}
        accessibilityState={accessibilityState}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        aria-expanded={rowExpanded}
        style={rowStyle}
        highlightStyle={surfaceStyles.selected}
        onHighlightChange={setIsHighlighted}
        onPressIn={draggable ? handlePressIn : undefined}
        onPress={handlePress}
        testID={header.testID}
      >
        <GroupHeaderBody
          header={header}
          isHovered={isHovered}
          backdrop={backdrop}
          isArchiving={false}
          onBeforeCreateNavigate={onBeforeCreateNavigate}
          fold={fold}
          accessory={accessory}
        />
      </PressHighlight>
    </View>
  );

  return draggable ? <DragHandle variant="container">{headerButton}</DragHandle> : headerButton;
}

function GroupHeaderBody({
  header,
  isHovered,
  backdrop,
  isArchiving,
  onBeforeCreateNavigate,
  extras,
  fold = extras?.fold,
  accessory,
}: {
  header: Header;
  isHovered: boolean;
  backdrop: SidebarSurfaceBackdrop;
  isArchiving: boolean;
  onBeforeCreateNavigate?: () => void;
  extras?: ProjectHeaderExtras;
  fold?: SidebarFoldPress;
  accessory?: ReactNode;
}) {
  const { t } = useTranslation();
  const revealsWithoutHover = useRevealsWithoutHover();
  const isTouchSizing = controlSizingForLayout(useIsCompactFormFactor()) === "touch";

  const stores = useSidebarModelStores();
  const create = header.create;
  const handleCreate = useCallback(() => {
    if (!create) return;
    navigateToCreateTarget(create, stores.selectionStore.getRawServerId(), onBeforeCreateNavigate);
  }, [create, onBeforeCreateNavigate, stores]);

  const showInlineChevron =
    header.chevron === "afterTitle" || (header.chevron === "adaptive" && isTouchSizing);
  const showTrailingChevron =
    header.chevron === "trailing" || (header.chevron === "adaptive" && !isTouchSizing);

  let createAccessibilityLabel = "";
  if (create) {
    createAccessibilityLabel =
      create.kind === "inProject"
        ? t("sidebar.workspace.actions.createWorkspaceFor", { projectName: create.displayName })
        : t("sidebar.noProject.createWorkspace");
  }

  return (
    <>
      <View style={styles.groupHeaderLeft}>
        {header.mark ? (
          <GroupHeaderMark
            mark={header.mark}
            title={header.title}
            backdrop={backdrop}
            isArchiving={isArchiving}
          />
        ) : null}
        <View style={styles.titleGroup}>
          <Text style={sidebarGroupStyles.name} numberOfLines={1}>
            {header.title}
          </Text>
          {showInlineChevron ? (
            <SidebarInlineChevron
              collapsed={header.collapsed}
              testID={header.inlineChevronTestID}
              fold={fold}
            />
          ) : null}
        </View>
      </View>
      <GroupHeaderTrailingActions
        showChevron={showTrailingChevron}
        header={header}
        extras={extras}
        fold={fold}
        accessory={accessory}
      >
        {create ? (
          <SidebarGroupNewWorkspaceButton
            accessibilityLabel={createAccessibilityLabel}
            onPress={handleCreate}
            visible={isHovered || revealsWithoutHover}
            testID={create.testID}
          />
        ) : null}
      </GroupHeaderTrailingActions>
    </>
  );
}

// The drag handle around the header lifts the project for the keys that press a button in it.
// A plugin part that draws nothing must leave no gap, so the wrapper has no box.
const pluginPartsWebProps = {
  style: { display: "contents" },
  dataSet: { dndIgnore: "true" },
} as const;

/** `children` is the create button of the header, or null. */
function GroupHeaderTrailingActions({
  header,
  showChevron,
  extras,
  fold,
  accessory,
  children,
}: {
  header: Header;
  showChevron: boolean;
  extras?: ProjectHeaderExtras;
  fold?: SidebarFoldPress;
  accessory?: ReactNode;
  children: ReactNode;
}) {
  const hasHeaderItems = extras !== undefined && extras.headerItems.length > 0;
  const hasOwnActions = header.create !== null || showChevron;
  if (!hasOwnActions && !hasHeaderItems && !accessory) return null;

  const pluginParts = (
    <>
      {accessory}
      {extras ? (
        <PluginProjectHeaderItems
          targets={extras.headerItems}
          displayName={extras.displayName}
          claimItem={extras.claimHeaderItem}
        />
      ) : null}
    </>
  );
  return (
    <View style={[sidebarGroupStyles.trailingActions, !hasOwnActions && styles.itemOnRail]}>
      {platformIsWeb ? <View {...pluginPartsWebProps}>{pluginParts}</View> : pluginParts}
      {children}
      {showChevron ? <SidebarGroupChevron collapsed={header.collapsed} fold={fold} /> : null}
    </View>
  );
}

function GroupHeaderMark({
  mark,
  title,
  backdrop,
  isArchiving,
}: {
  mark: Mark;
  title: string;
  backdrop: SidebarSurfaceBackdrop;
  isArchiving: boolean;
}) {
  switch (mark.kind) {
    case "icon":
      return (
        <ProjectLeadingVisual
          displayName={title}
          iconDataUri={mark.uri}
          statusBucket={mark.status}
          projectViewKey={mark.viewKey}
          backdrop={backdrop}
          isArchiving={isArchiving}
        />
      );
    case "folder":
      return (
        <View style={styles.leadingVisualSlot}>
          <DensityIcon icon={NoProjectFolderIcon} size="md" color="foregroundMuted" />
        </View>
      );
    case "bucket":
      return (
        <View style={styles.leadingVisualSlot}>
          <StatusBucketIcon bucket={mark.bucket} />
        </View>
      );
  }
}

function StatusBucketIcon({ bucket }: { bucket: StatusBucket }) {
  switch (bucket) {
    case "needs_input":
      return <ThemedCircleAlert uniProps={needsInputGroupIconProps} />;
    case "failed":
      return <ThemedCircleX uniProps={failedGroupIconProps} />;
    case "attention":
      return <ThemedCircleCheck uniProps={attentionGroupIconProps} />;
    case "running":
      return <ThemedHalfCircle uniProps={runningGroupIconProps} />;
    case "waiting":
      return <ThemedWaitingRingIcon uniProps={waitingGroupIconProps} />;
    case "done":
      return <ThemedCircleCheck uniProps={mutedGroupIconProps} />;
  }
}

function ProjectMenuItems({
  projectViewKey,
  settingsTarget,
  projectPath,
  onRemoveProject,
  removeProjectStatus,
}: {
  projectViewKey: string;
  settingsTarget: { serverId: string; projectId: string } | null;
  projectPath: string;
  onRemoveProject: () => void;
  removeProjectStatus: "idle" | "pending" | "success";
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const localDaemonServerId = useLocalDaemonServerId();
  const handleOpenProjectSettings = useCallback(() => {
    if (!settingsTarget) return;
    router.navigate(buildProjectSettingsRoute(settingsTarget.serverId, settingsTarget.projectId));
  }, [settingsTarget]);
  const canOpenInNewWindow = getIsElectron() && projectPath.trim().length > 0;
  const handleOpenInNewWindow = useCallback(() => {
    const trimmedPath = projectPath.trim();
    if (trimmedPath.length === 0) return;
    void getDesktopHost()
      ?.window?.openNew?.({ pendingOpenProjectPath: trimmedPath })
      ?.catch((error) => {
        console.warn("[sidebar] openNew failed", error);
        toast.error(t("sidebar.project.actions.openNewWindowFailed"));
      });
  }, [projectPath, t, toast]);

  return (
    <>
      {settingsTarget ? (
        <ContextMenuItem
          testID={`sidebar-project-menu-open-settings-${projectViewKey}`}
          leading={settingsLeadingIcon}
          onSelect={handleOpenProjectSettings}
        >
          {t("sidebar.project.actions.openSettings")}
        </ContextMenuItem>
      ) : null}
      {canOpenInNewWindow ? (
        <ContextMenuItem
          testID={`sidebar-project-menu-open-new-window-${projectViewKey}`}
          leading={openInNewWindowLeadingIcon}
          onSelect={handleOpenInNewWindow}
        >
          {t("sidebar.project.actions.openNewWindow")}
        </ContextMenuItem>
      ) : null}
      <OpenInFileManagerMenuItem
        serverId={localDaemonServerId}
        surface="context"
        path={projectPath}
        testID={`sidebar-project-menu-open-folder-${projectViewKey}`}
      />
      <ContextMenuItem
        testID={`sidebar-project-menu-remove-${projectViewKey}`}
        leading={trash2LeadingIcon}
        status={removeProjectStatus}
        pendingLabel={t("sidebar.project.actions.removing")}
        onSelect={onRemoveProject}
      >
        {t("sidebar.project.actions.remove")}
      </ContextMenuItem>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  displayMenuRailSlot: sectionActionSlot(SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE),
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  groupHeaderWithMenu: {
    position: "relative",
    justifyContent: "space-between",
  },
  groupHeaderDragging: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    transform: [{ scale: 1.02 }],
    zIndex: 3,
    ...theme.shadow.md,
  },
  // With no '+' and no trailing chevron, a plugin's glyph is the last control and takes the rail.
  itemOnRail: {
    marginRight: trailingRailMargin(iconSizeFor("md")),
  },
  groupHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flex: 1,
    minWidth: 0,
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    flex: 1,
    minWidth: 0,
  },
  leadingVisualSlot: {
    position: "relative",
    width: densityIconBox("md"),
    height: densityIconBox("md"),
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
}));
