import type { AgentRef, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type {
  SidebarAgentRowProps,
  SidebarProjectHeaderProps,
  SidebarProjectListProps,
  SidebarRowFold as PluginRowFold,
  SidebarRowMenuItem,
  SidebarRowOrderProps,
  SidebarWorkspaceRowProps,
} from "@getpaseo/plugin/client/ui";
import { QueryClientProvider, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type {
  GestureResponderHandlers,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView as NativeScrollView,
  ScrollViewProps,
} from "react-native";
import { withUnistyles } from "react-native-unistyles";
import {
  SidebarRowExtrasProvider,
  type SidebarRowExtraMenuItem,
  type SidebarRowExtras,
} from "@/components/sidebar/sidebar-row-extras";
import { useSidebarAppToast, useSidebarToast } from "@/components/sidebar/sidebar-toast-region";
import { chatRowKey } from "@/components/sidebar/workspace-tree";
import { ScrollView } from "@/components/ui/scroll-view";
import { ToastApiProvider } from "@/contexts/toast-context";
import { queryClient } from "@/data/query-client";
import { useDragScrollContainer, type SortableListRenderItemInfo } from "@/dnd";
import { useSidebarWorkspacePinController } from "@/hooks/use-sidebar-workspace-pin";
import type {
  SidebarProjectEntry,
  SidebarWorkspaceEntry,
} from "@/hooks/use-sidebar-workspaces-list";
import { Icon } from "@/plugins/icons";
import { useSidebarViewKit, type SidebarViewRowComponents } from "@/plugins/sidebar-view/rows";
import { projectIconForViewKey } from "@/projects/icons";
import { registerSidebarVisibleWorkspaceKeysReader } from "@/sidebar-selection";
import type { Theme } from "@/styles/theme";
import { toErrorMessage } from "@/utils/error-messages";
import type { SidebarShortcutWorkspace } from "@/utils/sidebar-shortcuts";
import { persistViewProjectReorder } from "./actions";
import {
  useSidebarKnownWorkspaceKeys,
  useSidebarModelStores,
  useSidebarViewValue,
  useSidebarViewWorkspaceEntry,
  type SidebarViewSnapshot,
} from "./model-provider";
import {
  buildNoProjectHeader,
  buildProjectHeader,
  readHostCapabilities,
  reuseHeader,
} from "./projection";
import { SidebarChatRowBound } from "./sidebar-chat-row";
import { SidebarDragSequence } from "./sidebar-drag-sequence";
import { SidebarHeader } from "./sidebar-header";
import { SidebarWorkspaceRowBound } from "./sidebar-workspace-row";
import type { Header, SidebarRowPlacement } from "./types";
import type { SidebarRowFold } from "./use-sidebar-row-fold";

const NO_MENU_ITEMS: readonly SidebarRowMenuItem[] = [];
const PROJECT_LIST_STYLE = { width: "100%" } as const;
const MENU_ICON_SIZE = 14;
const ThemedIcon = withUnistyles(Icon);
const mutedIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const workspaceKeyOf = (ref: WorkspaceRef) => `${ref.hostId}:${ref.id}`;
const readView = (view: SidebarViewSnapshot) => view;

/** A plugin view has the plugin's query cache and the app's toasts. Paseo's own rows need neither. */
function AppScope({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastApiProvider api={useSidebarToast()}>{children}</ToastApiProvider>
    </QueryClientProvider>
  );
}

/** Gives what a plugin draws inside one of Paseo's rows the plugin's scope back. */
function PluginScope({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ToastApiProvider api={useSidebarAppToast()}>{children}</ToastApiProvider>
    </QueryClientProvider>
  );
}

function usePluginNode(node: ReactNode): ReactNode {
  const client = useQueryClient();
  return useMemo(
    () => (node ? <PluginScope client={client}>{node}</PluginScope> : null),
    [client, node],
  );
}

function useRowFold(fold: PluginRowFold | undefined): SidebarRowFold | undefined {
  const { folded, count, needsInput = false, status, onToggle } = fold ?? {};
  // The row compares it by identity, and a plugin makes a new one for each render.
  return useMemo(
    () =>
      folded === undefined || count === undefined || !onToggle
        ? undefined
        : { folded, count, needsInput, statusBucket: status, onToggle },
    [count, folded, needsInput, onToggle, status],
  );
}

function useRowExtras(meta: ReactNode, menuItems: readonly SidebarRowMenuItem[]): SidebarRowExtras {
  const toast = useSidebarAppToast();
  const scopedMeta = usePluginNode(meta);
  return useMemo(() => {
    const select = async (item: SidebarRowMenuItem) => {
      try {
        await item.onSelect();
      } catch (error) {
        toast.error(toErrorMessage(error));
      }
    };
    return {
      meta: scopedMeta,
      menuItems: menuItems.map(
        (item): SidebarRowExtraMenuItem => ({
          id: item.id,
          label: item.label,
          leading: item.icon ? (
            <ThemedIcon icon={item.icon} size={MENU_ICON_SIZE} uniProps={mutedIconMapping} />
          ) : null,
          onSelect: () => void select(item),
        }),
      ),
    };
  }, [menuItems, scopedMeta, toast]);
}

function WorkspaceRow({
  workspace: ref,
  depth = 0,
  fold,
  showProject = false,
  standsForChats = false,
  meta,
  menuItems = NO_MENU_ITEMS,
  dragHandlers,
}: SidebarWorkspaceRowProps) {
  const workspace = useSidebarViewWorkspaceEntry(workspaceKeyOf(ref));
  const rowFold = useRowFold(fold);
  const extras = useRowExtras(meta, menuItems);
  if (!workspace) return null;
  return (
    <AppScope>
      <SidebarRowExtrasProvider value={extras}>
        <WorkspaceEntryRow
          workspace={workspace}
          depth={depth}
          fold={rowFold}
          showProject={showProject}
          standsForChats={standsForChats}
          dragHandlers={dragHandlers}
        />
      </SidebarRowExtrasProvider>
    </AppScope>
  );
}

function WorkspaceEntryRow({
  workspace,
  depth,
  fold,
  showProject,
  standsForChats,
  dragHandlers,
}: {
  workspace: SidebarWorkspaceEntry;
  depth: number;
  fold: SidebarRowFold | undefined;
  showProject: boolean;
  standsForChats: boolean;
  dragHandlers: GestureResponderHandlers | undefined;
}) {
  const { serverId, workspaceKey, projectName, projectViewKey } = workspace;
  const onToggleWorkspacePin = useSidebarWorkspacePinController();
  const hostBadge = useSidebarViewValue((view) => view.badges.get(serverId) ?? null);
  const canPin = useSidebarViewValue((view) => view.pinning.has(serverId));
  const icon = useSidebarViewValue((view) => projectIconForViewKey(view.icons, projectViewKey));
  const row = useMemo<SidebarRowPlacement>(
    () => ({
      key: workspaceKey,
      project: showProject && projectName ? { name: projectName, icon } : null,
      hostBadge,
      canPin,
    }),
    [canPin, hostBadge, icon, projectName, showProject, workspaceKey],
  );
  return (
    <SidebarWorkspaceRowBound
      row={row}
      workspace={workspace}
      onToggleWorkspacePin={onToggleWorkspacePin}
      reserveIdleStatusIndicatorSpace
      leads={standsForChats}
      depth={depth}
      fold={fold}
      draggable={false}
      isDragging={false}
      dragHandlers={dragHandlers}
    />
  );
}

function useNestedChat(workspace: WorkspaceRef, agent: AgentRef) {
  const entry = useSidebarViewWorkspaceEntry(workspaceKeyOf(workspace));
  return entry?.chats?.nested.find(({ agentId }) => agentId === agent.id);
}

function AgentRow({ workspace, agent, depth = 0, fold }: SidebarAgentRowProps) {
  const chat = useNestedChat(workspace, agent);
  const rowFold = useRowFold(fold);
  if (!chat) return null;
  return (
    <AppScope>
      <SidebarChatRowBound
        rowKey={chatRowKey(workspace.hostId, agent.id)}
        serverId={workspace.hostId}
        chat={chat}
        depth={depth}
        fold={rowFold}
      />
    </AppScope>
  );
}

function findProject(
  projects: readonly SidebarProjectEntry[],
  ref: ProjectRef,
): SidebarProjectEntry | undefined {
  return projects.find((project) =>
    project.hosts.some((host) => host.serverId === ref.hostId && host.projectId === ref.id),
  );
}

function useProjectHeader({
  project: ref,
  collapsed,
  status = null,
}: Pick<SidebarProjectHeaderProps, "project" | "collapsed"> & {
  status?: SidebarProjectHeaderProps["status"] | null;
}): Header | null {
  const { t } = useTranslation();
  const view = useSidebarViewValue(readView);
  const project = ref ? findProject(view.projects, ref) : null;
  const headerRef = useRef<Header | null>(null);
  return useMemo(() => {
    if (project === undefined) return null;
    const input = { ...view, hosts: readHostCapabilities(view.capabilities), collapsed };
    const header = project
      ? buildProjectHeader(project, { ...input, status })
      : buildNoProjectHeader(view.unownedWorkspaces, { ...input, t });
    headerRef.current = reuseHeader(headerRef.current, header);
    return headerRef.current;
  }, [collapsed, project, status, t, view]);
}

interface ProjectDrag {
  isDragging: boolean;
  /** Tells the list what the entry's header shows, for the preview of its drag. */
  showHeader(header: Header): void;
}

/** The drag of the list entry around a project header. Null outside a project list. */
const ProjectDragContext = createContext<ProjectDrag | null>(null);
/** False in the drag preview, which the app draws outside the plugin's view. */
const InProjectListContext = createContext(false);

function ProjectHeader({
  project,
  collapsed,
  onToggle,
  status,
  accessory,
  namePress,
}: SidebarProjectHeaderProps) {
  const { dismiss } = useSidebarViewKit("SidebarProjectHeader");
  const drag = useContext(ProjectDragContext);
  const header = useProjectHeader({ project, collapsed, status });
  const scopedAccessory = usePluginNode(accessory);
  const handleToggleFold = useCallback(() => onToggle(), [onToggle]);
  const showHeader = drag?.showHeader;
  useLayoutEffect(() => {
    if (header) showHeader?.(header);
  }, [header, showHeader]);
  if (!header) return null;
  return (
    <AppScope>
      <SidebarHeader
        header={header}
        onToggleFold={handleToggleFold}
        onBeforeCreateNavigate={dismiss}
        draggable={drag !== null}
        isDragging={drag?.isDragging}
        accessory={scopedAccessory}
        namePress={namePress}
      />
    </AppScope>
  );
}

interface ProjectListEntry {
  viewKey: string;
  refs: ProjectRef[];
}

const entryKeyExtractor = (entry: ProjectListEntry) => entry.viewKey;

function groupByProject(
  projects: readonly SidebarProjectEntry[],
  refs: readonly ProjectRef[],
): ProjectListEntry[] {
  const entries = new Map<string, ProjectListEntry>();
  for (const ref of refs) {
    const viewKey = findProject(projects, ref)?.viewKey;
    if (!viewKey) continue;
    const entry = entries.get(viewKey);
    if (entry) entry.refs.push(ref);
    else entries.set(viewKey, { viewKey, refs: [ref] });
  }
  return [...entries.values()];
}

const keepFold = () => {};

/**
 * The preview of a drag draws Paseo's header only. What the plugin draws could need a context of
 * the plugin's own, which does not reach the preview.
 */
function ProjectListItem({
  entry,
  isDragging,
  headers,
  renderProject,
}: {
  entry: ProjectListEntry;
  isDragging: boolean;
  headers: Map<string, Header>;
  renderProject: SidebarProjectListProps["renderProject"];
}) {
  const inList = useContext(InProjectListContext);
  const { viewKey, refs } = entry;
  const drag = useMemo<ProjectDrag>(
    () => ({ isDragging, showHeader: (header) => void headers.set(viewKey, header) }),
    [headers, isDragging, viewKey],
  );
  if (!inList) {
    const header = headers.get(viewKey);
    return header ? <SidebarHeader header={header} onToggleFold={keepFold} isDragging /> : null;
  }
  return (
    <ProjectDragContext.Provider value={drag}>{renderProject(refs[0])}</ProjectDragContext.Provider>
  );
}

function ProjectList({ projects: refs, renderProject, onReorder }: SidebarProjectListProps) {
  const { parentGestureRef } = useSidebarViewKit("SidebarProjectList");
  const projects = useSidebarViewValue((view) => view.projects);
  const entries = useMemo(() => groupByProject(projects, refs), [projects, refs]);
  const [headers] = useState(() => new Map<string, Header>());
  const renderItem = useCallback(
    ({ item, isDragging }: SortableListRenderItemInfo<ProjectListEntry>) => (
      <ProjectListItem
        entry={item}
        isDragging={isDragging}
        headers={headers}
        renderProject={renderProject}
      />
    ),
    [headers, renderProject],
  );
  const handleReorderKeys = useCallback(
    (keys: string[]) => {
      persistViewProjectReorder(keys);
      const refsByKey = new Map(entries.map((entry) => [entry.viewKey, entry.refs]));
      onReorder?.(keys.flatMap((key) => refsByKey.get(key) ?? []));
    },
    [entries, onReorder],
  );
  return (
    <InProjectListContext.Provider value>
      <SidebarDragSequence
        items={entries}
        keyExtractor={entryKeyExtractor}
        renderItem={renderItem}
        onReorderKeys={handleReorderKeys}
        testID="sidebar-view-project-list"
        containerStyle={PROJECT_LIST_STYLE}
        parentGestureRef={parentGestureRef}
        virtualized={false}
      />
    </InProjectListContext.Provider>
  );
}

/** The kit's ScrollView in a sidebar view. A project dragged to its edge scrolls it. */
const ViewScroll = forwardRef<NativeScrollView, ScrollViewProps>(function ViewScroll(
  { onScroll, onContentSizeChange, onLayout, scrollEventThrottle, ...props },
  ref,
) {
  const scrollRef = useRef<NativeScrollView>(null);
  useImperativeHandle(ref, () => scrollRef.current as NativeScrollView, []);
  const { scrollProps, ScrollScope } = useDragScrollContainer({
    scrollRef,
    axis: "vertical",
    disabled: props.horizontal ?? false,
  });
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollProps.onScroll(event);
      onScroll?.(event);
    },
    [onScroll, scrollProps],
  );
  const handleContentSizeChange = useCallback(
    (width: number, height: number) => {
      scrollProps.onContentSizeChange(width, height);
      onContentSizeChange?.(width, height);
    },
    [onContentSizeChange, scrollProps],
  );
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      scrollProps.onLayout(event);
      onLayout?.(event);
    },
    [onLayout, scrollProps],
  );
  return (
    <ScrollScope>
      <ScrollView
        {...props}
        ref={scrollRef}
        onScroll={handleScroll}
        onContentSizeChange={handleContentSizeChange}
        onLayout={handleLayout}
        scrollEventThrottle={scrollEventThrottle ?? scrollProps.scrollEventThrottle}
      />
    </ScrollScope>
  );
});

function RowOrder({ workspaces }: SidebarRowOrderProps): null {
  const { shortcutStore } = useSidebarModelStores();
  const knownKeys = useSidebarKnownWorkspaceKeys();
  const keysRef = useRef<readonly string[]>([]);

  useLayoutEffect(() => {
    // A view can show a workspace more than once: the map keeps its first place.
    const rows = new Map<string, SidebarShortcutWorkspace>();
    for (const ref of workspaces) {
      const workspaceKey = workspaceKeyOf(ref);
      // A workspace that Paseo does not know has no row, so it takes no number.
      if (!knownKeys.has(workspaceKey)) continue;
      rows.set(workspaceKey, { serverId: ref.hostId, workspaceId: ref.id, workspaceKey });
    }
    keysRef.current = [...rows.keys()];
    shortcutStore.setViewOrder([...rows.values()]);
  }, [knownKeys, shortcutStore, workspaces]);
  useLayoutEffect(() => () => shortcutStore.setViewOrder(null), [shortcutStore]);
  useEffect(() => registerSidebarVisibleWorkspaceKeysReader(() => keysRef.current), []);

  return null;
}

/** Paseo's own rows for a plugin's sidebar view. They draw from the data before the list's filters. */
export const sidebarViewRows: SidebarViewRowComponents = {
  WorkspaceRow,
  AgentRow,
  ProjectHeader,
  ProjectList,
  RowOrder,
  ScrollView: ViewScroll,
};
