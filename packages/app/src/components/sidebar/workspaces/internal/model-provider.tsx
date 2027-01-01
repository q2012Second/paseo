import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { QueryClientContext, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSidebarRowItems } from "@/components/sidebar/display-preferences/model";
import {
  filterWorkspacesByLabels,
  resolveActiveLabelFilter,
} from "@/components/sidebar/sidebar-labels";
import {
  filterWorkspacesByProjects,
  resolveActiveProjectFilters,
} from "@/components/sidebar/sidebar-project-filter";
import {
  useSidebarSelectedWorkspace,
  useSidebarWorkspaceHighlightEnabled,
} from "@/components/sidebar/sidebar-selected-workspace";
import { usePinnedSidebarKeys } from "@/hooks/use-sidebar-pins";
import { useSidebarWorkspaceEntries } from "@/hooks/use-sidebar-workspace-entries";
import {
  formatRegisteredHostIdsKey,
  shouldShowSidebarHostLabels,
  useSidebarWorkspacesList,
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
  type SidebarWorkspacePlacement,
} from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { useHostBadges } from "@/hosts/use-host-badges";
import { usePluginHiddenWorkspaceKeys } from "@/plugins/workspace-row-filters";
import { useProjectIcons } from "@/projects/icons";
import { useHostFeatureMap } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import {
  hasActiveSidebarLabelFilter,
  type SidebarLabelFilter,
  useSidebarViewStore,
  type SidebarGroupMode,
} from "@/stores/sidebar-view-store";
import { resolveSidebarProjectIconTargets } from "@/utils/sidebar-project-row-model";
import {
  buildSidebarShortcutSections,
  type SidebarShortcutModel,
  type SidebarShortcutWorkspace,
} from "@/utils/sidebar-shortcuts";
import { areStringSetsEqual } from "@/utils/string-set-equality";
import { useWorkspaceLabelProjection } from "@/workspace-labels";
import { useOpenChatRowKey } from "./open-sidebar-chat";
import {
  buildSidebarProjection,
  buildSidebarShortcutsProjection,
  resolveEffectiveSidebarSelection,
} from "./projection";
import type { HostSidebarCapabilities, SidebarProjection, WorkspaceRef } from "./types";

const EMPTY_WORKSPACE_ENTRIES: ReadonlyMap<string, SidebarWorkspaceEntry> = new Map();
const EMPTY_PLACEMENTS: SidebarWorkspacePlacement[] = [];
const EMPTY_PROJECTS: SidebarProjectEntry[] = [];
const EMPTY_STRINGS: readonly string[] = [];
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_ICONS: ReadonlyMap<string, string | null> = new Map();
const EMPTY_BADGES: ReadonlyMap<string, HostBadgeModel> = new Map();
const NOOP = () => {};
const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

const EMPTY_SHORTCUT_MODEL: SidebarShortcutModel = {
  shortcutTargets: [],
  shortcutIndexByWorkspaceKey: new Map(),
};

const EMPTY_PROJECTION: SidebarProjection = {
  sections: [],
  shortcuts: EMPTY_SHORTCUT_MODEL,
  scrollTestID: "sidebar-project-workspace-list-scroll",
};

class ExternalValueStore<T> {
  private snapshot: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.snapshot = initial;
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  publishSilent(next: T): void {
    this.snapshot = next;
  }

  publish(next: T, isEqual: (a: T, b: T) => boolean = Object.is): void {
    if (isEqual(this.snapshot, next)) return;
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

class KeyedListeners {
  private readonly listenersByKey = new Map<string, Set<() => void>>();

  subscribeKey = (key: string, listener: () => void) => {
    let listeners = this.listenersByKey.get(key);
    if (!listeners) {
      listeners = new Set();
      this.listenersByKey.set(key, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = this.listenersByKey.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listenersByKey.delete(key);
      }
    };
  };

  subscribeKeys = (keys: readonly string[], listener: () => void) => {
    const unsubscribes = keys.map((key) => this.subscribeKey(key, listener));
    return () => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  };

  notifyKeys(keys: readonly string[]): void {
    if (this.listenersByKey.size === 0 || keys.length === 0) return;
    const notified = new Set<() => void>();
    for (const key of keys) {
      const listeners = this.listenersByKey.get(key);
      if (!listeners) continue;
      for (const listener of listeners) {
        if (!notified.has(listener)) {
          notified.add(listener);
          listener();
        }
      }
    }
  }
}

export interface SidebarEntriesStore {
  getSnapshot: () => ReadonlyMap<string, SidebarWorkspaceEntry>;
  getEntry: (workspaceKey: string) => SidebarWorkspaceEntry | undefined;
  subscribeKey: (workspaceKey: string, listener: () => void) => () => void;
  subscribeKeys: (keys: readonly string[], listener: () => void) => () => void;
  subscribeAll: (listener: () => void) => () => void;
}

class SidebarEntriesStoreController implements SidebarEntriesStore {
  private snapshot: ReadonlyMap<string, SidebarWorkspaceEntry>;
  private readonly allListeners = new Set<() => void>();
  private readonly keyedListeners = new KeyedListeners();

  constructor(initialSnapshot: ReadonlyMap<string, SidebarWorkspaceEntry>) {
    this.snapshot = initialSnapshot;
  }

  getSnapshot = () => this.snapshot;

  getEntry = (workspaceKey: string) => this.snapshot.get(workspaceKey);

  subscribeAll = (listener: () => void) => {
    this.allListeners.add(listener);
    return () => {
      this.allListeners.delete(listener);
    };
  };

  subscribeKey = this.keyedListeners.subscribeKey;

  subscribeKeys = this.keyedListeners.subscribeKeys;

  publish(nextSnapshot: ReadonlyMap<string, SidebarWorkspaceEntry>): void {
    const prevSnapshot = this.snapshot;
    if (prevSnapshot === nextSnapshot) return;

    const changedKeys: string[] = [];
    for (const [key, nextEntry] of nextSnapshot) {
      if (prevSnapshot.get(key) !== nextEntry) {
        changedKeys.push(key);
      }
    }
    for (const key of prevSnapshot.keys()) {
      if (!nextSnapshot.has(key)) {
        changedKeys.push(key);
      }
    }
    if (changedKeys.length === 0) return;

    this.snapshot = nextSnapshot;

    for (const listener of this.allListeners) {
      listener();
    }
    this.keyedListeners.notifyKeys(changedKeys);
  }
}

/**
 * Holds the list's shortcut model and, while a plugin view draws the rows in an order of its own,
 * the model of that order. Both producers publish the list's model, so the order holds whichever
 * of them runs.
 */
class SidebarShortcutStoreController {
  private listModel = EMPTY_SHORTCUT_MODEL;
  private viewOrder: { keys: readonly string[]; model: SidebarShortcutModel } | null = null;
  private readonly store = new ExternalValueStore<SidebarModel>({
    shortcutModel: EMPTY_SHORTCUT_MODEL,
  });

  getSnapshot = this.store.getSnapshot;

  subscribe = this.store.subscribe;

  getListModel = () => this.listModel;

  publishList(model: SidebarShortcutModel): void {
    this.listModel = model;
    this.commit();
  }

  setViewOrder(workspaces: readonly SidebarShortcutWorkspace[] | null): void {
    if (!workspaces) {
      this.viewOrder = null;
    } else {
      const keys = workspaces.map((workspace) => workspace.workspaceKey);
      if (this.viewOrder && areStringListsEqual(this.viewOrder.keys, keys)) return;
      this.viewOrder = {
        keys,
        model: buildSidebarShortcutSections({ sections: [{ workspaces }] }),
      };
    }
    this.commit();
  }

  private commit(): void {
    this.store.publish(
      { shortcutModel: this.viewOrder?.model ?? this.listModel },
      areShortcutModelsEqual,
    );
  }
}

interface SidebarSelectionSnapshot {
  raw: WorkspaceRef | null;
  effective: WorkspaceRef | null;
  effectiveKey: string | null;
  /** The row that stands for what is open: a chat's own row, else its workspace's. */
  openRowKey: string | null;
}

const EMPTY_SELECTION_SNAPSHOT: SidebarSelectionSnapshot = {
  raw: null,
  effective: null,
  effectiveKey: null,
  openRowKey: null,
};

function areWorkspaceRefsEqual(a: WorkspaceRef | null, b: WorkspaceRef | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.serverId === b.serverId && a.workspaceId === b.workspaceId;
}

class SidebarSelectionStoreController {
  private snapshot: SidebarSelectionSnapshot = EMPTY_SELECTION_SNAPSHOT;
  private readonly keyedListeners = new KeyedListeners();

  getEffectiveKey = (): string | null => this.snapshot.effectiveKey;

  getOpenRowKey = (): string | null => this.snapshot.openRowKey;

  getEffectiveSelection = (): WorkspaceRef | null => this.snapshot.effective;

  getRawServerId = (): string | null => this.snapshot.raw?.serverId ?? null;

  subscribeKey = this.keyedListeners.subscribeKey;

  subscribeKeys = this.keyedListeners.subscribeKeys;

  publish(next: {
    raw: WorkspaceRef | null;
    effective: WorkspaceRef | null;
    openChatRowKey: string | null;
  }): void {
    const prev = this.snapshot;
    const nextEffectiveKey = next.effective
      ? `${next.effective.serverId}:${next.effective.workspaceId}`
      : null;
    const rawEqual = areWorkspaceRefsEqual(prev.raw, next.raw);
    const effectiveEqual = prev.effectiveKey === nextEffectiveKey;
    const nextOpenRowKey = next.openChatRowKey ?? nextEffectiveKey;
    const openRowEqual = prev.openRowKey === nextOpenRowKey;
    if (rawEqual && effectiveEqual && openRowEqual) return;

    this.snapshot = {
      raw: rawEqual ? prev.raw : next.raw,
      effective: effectiveEqual ? prev.effective : next.effective,
      effectiveKey: nextEffectiveKey,
      openRowKey: nextOpenRowKey,
    };

    const changedKeys = [
      ...(effectiveEqual ? [] : [prev.effectiveKey, nextEffectiveKey]),
      ...(openRowEqual ? [] : [prev.openRowKey, nextOpenRowKey]),
    ].filter((key) => key !== null);
    this.keyedListeners.notifyKeys(changedKeys);
  }
}

type ArrangementBucket = "project" | "grouped";

interface ExpandedStoreState {
  bucket: ArrangementBucket | null;
  keys: ReadonlySet<string>;
  scrollResetVersion: number;
}

function arrangementBucketFor(groupMode: SidebarGroupMode): ArrangementBucket {
  return groupMode === "project" ? "project" : "grouped";
}

function withoutHiddenPlacements(
  placements: SidebarWorkspacePlacement[],
  hiddenKeys: ReadonlySet<string>,
): SidebarWorkspacePlacement[] {
  if (hiddenKeys.size === 0) return placements;
  const shown = placements.filter((placement) => !hiddenKeys.has(placement.workspaceKey));
  return shown.length === placements.length ? placements : shown;
}

export interface SidebarDisplayModel {
  /**
   * Every project the sidebar could show, before any filter narrows it.
   *
   * `projects` is the FILTERED list. A surface that offers a filter picker must read this one, or
   * narrowing the filter deletes the rows that would undo it.
   */
  allProjects: SidebarProjectEntry[];
  /** The project filter as it is actually being applied — see `resolveActiveProjectFilters`. */
  resolvedProjectFilters: readonly string[];
  resolvedLabelFilter: SidebarLabelFilter;
  workspaceSortSupported: boolean;
}

export interface SidebarModel {
  shortcutModel: SidebarShortcutModel;
}

export interface SidebarVisualSnapshot {
  projection: SidebarProjection;
  scrollResetVersion: number;
}

/**
 * What a plugin sidebar view's rows and headers draw from. The project, label, background and
 * plugin filters belong to the list, so none of them narrows it.
 */
export interface SidebarViewSnapshot {
  projects: readonly SidebarProjectEntry[];
  unownedWorkspaces: readonly SidebarWorkspacePlacement[];
  icons: ReadonlyMap<string, string | null>;
  badges: ReadonlyMap<string, HostBadgeModel>;
  pinning: ReadonlySet<string>;
  connected: ReadonlySet<string>;
  capabilities: ReadonlyMap<string, HostSidebarCapabilities>;
  allServerIds: readonly string[];
}

const EMPTY_VIEW_SNAPSHOT: SidebarViewSnapshot = {
  projects: EMPTY_PROJECTS,
  unownedWorkspaces: EMPTY_PLACEMENTS,
  icons: EMPTY_ICONS,
  badges: EMPTY_BADGES,
  pinning: EMPTY_STRING_SET,
  connected: EMPTY_STRING_SET,
  capabilities: new Map(),
  allServerIds: EMPTY_STRINGS,
};

export interface SidebarListMeta {
  entriesStore: SidebarEntriesStore;
  /** Every workspace a plugin view can draw, those that the list's filters hide included. */
  viewEntriesStore: SidebarEntriesStore;
  isInitialLoad: boolean;
  isRevalidating: boolean;
  refreshAll: () => void;
}

export interface SidebarModelStores {
  shortcutStore: SidebarShortcutStoreController;
  displayStore: ExternalValueStore<SidebarDisplayModel>;
  visualStore: ExternalValueStore<SidebarVisualSnapshot>;
  listMetaStore: ExternalValueStore<SidebarListMeta>;
  primedStore: ExternalValueStore<string | null>;
  entriesStore: SidebarEntriesStoreController;
  viewStore: ExternalValueStore<SidebarViewSnapshot>;
  /** Every workspace before the list's filters. Both producers publish it. */
  knownKeysStore: ExternalValueStore<ReadonlySet<string>>;
  viewEntriesStore: SidebarEntriesStoreController;
  selectionStore: SidebarSelectionStoreController;
  expandedStore: ExternalValueStore<ExpandedStoreState>;
  toggleExpanded: (expandKey: string) => void;
  commitArrangementBucket: (bucket: ArrangementBucket) => void;
}

function createSidebarModelStores(): SidebarModelStores {
  const entriesStore = new SidebarEntriesStoreController(EMPTY_WORKSPACE_ENTRIES);
  const viewEntriesStore = new SidebarEntriesStoreController(EMPTY_WORKSPACE_ENTRIES);
  const selectionStore = new SidebarSelectionStoreController();
  const expandedStore = new ExternalValueStore<ExpandedStoreState>({
    bucket: null,
    keys: EMPTY_STRING_SET,
    scrollResetVersion: 0,
  });

  const toggleExpanded = (expandKey: string) => {
    const current = expandedStore.getSnapshot();
    const next = new Set(current.keys);
    if (!next.delete(expandKey)) {
      next.add(expandKey);
    }
    expandedStore.publish({ ...current, keys: next });
  };

  const commitArrangementBucket = (bucket: ArrangementBucket) => {
    const current = expandedStore.getSnapshot();
    if (current.bucket === bucket) return;
    if (current.bucket === null) {
      expandedStore.publishSilent({ ...current, bucket });
      return;
    }
    expandedStore.publish({
      bucket,
      keys: EMPTY_STRING_SET,
      scrollResetVersion: current.scrollResetVersion + 1,
    });
  };

  return {
    shortcutStore: new SidebarShortcutStoreController(),
    displayStore: new ExternalValueStore<SidebarDisplayModel>({
      allProjects: EMPTY_PROJECTS,
      resolvedProjectFilters: EMPTY_STRINGS,
      resolvedLabelFilter: { labels: [] },
      workspaceSortSupported: true,
    }),
    visualStore: new ExternalValueStore<SidebarVisualSnapshot>({
      projection: EMPTY_PROJECTION,
      scrollResetVersion: 0,
    }),
    listMetaStore: new ExternalValueStore<SidebarListMeta>({
      entriesStore,
      viewEntriesStore,
      isInitialLoad: true,
      isRevalidating: false,
      refreshAll: NOOP,
    }),
    primedStore: new ExternalValueStore<string | null>(null),
    entriesStore,
    viewStore: new ExternalValueStore(EMPTY_VIEW_SNAPSHOT),
    knownKeysStore: new ExternalValueStore(EMPTY_STRING_SET),
    viewEntriesStore,
    selectionStore,
    expandedStore,
    toggleExpanded,
    commitArrangementBucket,
  };
}

function areStringListsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function areDisplayModelsEqual(a: SidebarDisplayModel, b: SidebarDisplayModel): boolean {
  return (
    a.allProjects === b.allProjects &&
    a.workspaceSortSupported === b.workspaceSortSupported &&
    a.resolvedLabelFilter === b.resolvedLabelFilter &&
    areStringListsEqual(a.resolvedProjectFilters, b.resolvedProjectFilters)
  );
}

function areShortcutModelsEqual(a: SidebarModel, b: SidebarModel): boolean {
  return a.shortcutModel === b.shortcutModel;
}

function areVisualSnapshotsEqual(a: SidebarVisualSnapshot, b: SidebarVisualSnapshot): boolean {
  return a.projection === b.projection && a.scrollResetVersion === b.scrollResetVersion;
}

function areListMetasEqual(a: SidebarListMeta, b: SidebarListMeta): boolean {
  return (
    a.entriesStore === b.entriesStore &&
    a.viewEntriesStore === b.viewEntriesStore &&
    a.isInitialLoad === b.isInitialLoad &&
    a.isRevalidating === b.isRevalidating &&
    a.refreshAll === b.refreshAll
  );
}

const SidebarModelStoresContext = createContext<SidebarModelStores | null>(null);

function useSidebarFilteredData(options: {
  entriesEnabled: boolean;
  demandEnabled: boolean;
  initialPreviousEntries?: ReadonlyMap<string, SidebarWorkspaceEntry>;
}) {
  const list = useSidebarWorkspacesList({ enabled: true, demandEnabled: options.demandEnabled });
  const hiddenWorkspaceKeys = usePluginHiddenWorkspaceKeys({ enabled: true });
  const showBackground = useSidebarViewStore((state) => state.showBackground);
  const groupMode = useSidebarViewStore((state) => state.groupMode);
  const workspaceSort = useSidebarViewStore((state) => state.workspaceSort);
  const labelFilter = useSidebarViewStore((state) => state.labelFilter);
  const projectFilters = useSidebarViewStore((state) => state.projectFilters);
  const hostFilters = useSidebarViewStore((state) => state.hostFilters);
  const labelProjection = useWorkspaceLabelProjection();

  const collapsedProjectKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedProjectKeys,
  );
  const collapsedWorkspaceGroupKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceGroupKeys,
  );
  const collapsedWorkspaceKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceKeys,
  );
  const pinnedCollapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedPinned);
  const workspacesCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaces,
  );
  const pinnedWorkspaceOrder = useSidebarOrderStore((state) => state.pinnedWorkspaceOrder);

  const hasActiveHostFilter = hostFilters.length > 0;
  const resolvedProjectFilters = useMemo(
    () =>
      resolveActiveProjectFilters(
        projectFilters,
        new Set(list.projects.map((project) => project.viewKey)),
      ),
    [projectFilters, list.projects],
  );
  const hasActiveProjectFilter = resolvedProjectFilters.length > 0;

  const needsEntries =
    options.entriesEnabled ||
    groupMode !== "project" ||
    hasActiveSidebarLabelFilter(labelFilter) ||
    !showBackground;
  const workspaceEntriesByKey = useSidebarWorkspaceEntries(
    list.workspacePlacements,
    needsEntries,
    options.initialPreviousEntries,
  );

  const resolvedLabelFilter = useMemo(
    () =>
      resolveActiveLabelFilter({
        filter: labelFilter,
        projection: labelProjection,
        workspaces: workspaceEntriesByKey.values(),
      }),
    [labelFilter, labelProjection, workspaceEntriesByKey],
  );
  const hasActiveLabelFilter = hasActiveSidebarLabelFilter(resolvedLabelFilter);
  const filteredWorkspaceEntriesByKey = useMemo(() => {
    if (!needsEntries) return EMPTY_WORKSPACE_ENTRIES;
    if (
      showBackground &&
      !hasActiveProjectFilter &&
      !hasActiveLabelFilter &&
      hiddenWorkspaceKeys.size === 0
    ) {
      return workspaceEntriesByKey;
    }
    const byProject = filterWorkspacesByProjects({
      workspaces: [...workspaceEntriesByKey.values()],
      projectFilters: resolvedProjectFilters,
    });
    const filtered = filterWorkspacesByLabels({
      workspaces: byProject.filter(
        (workspace) =>
          (showBackground || !workspace.background) &&
          !hiddenWorkspaceKeys.has(workspace.workspaceKey),
      ),
      ...resolvedLabelFilter,
    });
    return new Map(filtered.map((workspace) => [workspace.workspaceKey, workspace]));
  }, [
    hasActiveLabelFilter,
    hasActiveProjectFilter,
    hiddenWorkspaceKeys,
    resolvedLabelFilter,
    needsEntries,
    resolvedProjectFilters,
    showBackground,
    workspaceEntriesByKey,
  ]);

  const visibleWorkspaceKeysRef = useRef<Set<string>>(new Set());
  const visibleWorkspaceKeys = useMemo(() => {
    const next = new Set(filteredWorkspaceEntriesByKey.keys());
    if (areStringSetsEqual(visibleWorkspaceKeysRef.current, next)) {
      return visibleWorkspaceKeysRef.current;
    }
    visibleWorkspaceKeysRef.current = next;
    return next;
  }, [filteredWorkspaceEntriesByKey]);

  // A plugin filter hides rows only. A project whose rows are all hidden keeps its header.
  const projectsWithoutHiddenRows = useMemo(() => {
    if (hiddenWorkspaceKeys.size === 0) return list.projects;
    return list.projects.map((project) => {
      const workspaces = withoutHiddenPlacements(project.workspaces, hiddenWorkspaceKeys);
      return workspaces === project.workspaces ? project : { ...project, workspaces };
    });
  }, [list.projects, hiddenWorkspaceKeys]);
  // Project filter keeps named empty projects; label filter prunes emptied projects.
  const filteredProjects = useMemo(() => {
    let projects = projectsWithoutHiddenRows;
    if (hasActiveProjectFilter) {
      const included = new Set(resolvedProjectFilters);
      projects = projects.filter((project) => included.has(project.viewKey));
    }
    if (hasActiveLabelFilter || !showBackground) {
      projects = projects.flatMap((project) => {
        const workspaces = project.workspaces.filter((workspace) =>
          visibleWorkspaceKeys.has(workspace.workspaceKey),
        );
        return workspaces.length > 0 || (!hasActiveLabelFilter && project.workspaces.length === 0)
          ? [workspaces.length === project.workspaces.length ? project : { ...project, workspaces }]
          : [];
      });
    }
    return projects;
  }, [
    showBackground,
    hasActiveLabelFilter,
    hasActiveProjectFilter,
    resolvedProjectFilters,
    projectsWithoutHiddenRows,
    visibleWorkspaceKeys,
  ]);

  const unownedWithoutHiddenRows = useMemo(
    () => withoutHiddenPlacements(list.unownedWorkspaces, hiddenWorkspaceKeys),
    [list.unownedWorkspaces, hiddenWorkspaceKeys],
  );
  const filteredUnownedWorkspaces = useMemo(() => {
    if (hasActiveProjectFilter) {
      return EMPTY_PLACEMENTS;
    }
    if (!hasActiveLabelFilter && showBackground) {
      return unownedWithoutHiddenRows;
    }
    const workspaces = unownedWithoutHiddenRows.filter((workspace) =>
      visibleWorkspaceKeys.has(workspace.workspaceKey),
    );
    return workspaces.length === unownedWithoutHiddenRows.length
      ? unownedWithoutHiddenRows
      : workspaces;
  }, [
    hasActiveLabelFilter,
    hasActiveProjectFilter,
    showBackground,
    unownedWithoutHiddenRows,
    visibleWorkspaceKeys,
  ]);
  // Rows a plugin filter hid are not a user filter: they must not raise the filter-empty state.
  const hasProjectsBeforeFilter =
    projectsWithoutHiddenRows.length > 0 || unownedWithoutHiddenRows.length > 0;

  const pinnable = useMemo(
    () => ({ projects: filteredProjects, unownedWorkspaces: filteredUnownedWorkspaces }),
    [filteredProjects, filteredUnownedWorkspaces],
  );
  const pinnedKeys = usePinnedSidebarKeys(pinnable, { enabled: true });

  return {
    list,
    groupMode,
    workspaceSort,
    hasActiveHostFilter,
    hasActiveProjectFilter,
    hasActiveLabelFilter,
    resolvedLabelFilter,
    resolvedProjectFilters,
    collapsedProjectKeys,
    collapsedWorkspaceGroupKeys,
    collapsedWorkspaceKeys,
    pinnedCollapsed,
    workspacesCollapsed,
    pinnedWorkspaceOrder,
    workspaceEntriesByKey,
    filteredWorkspaceEntriesByKey,
    filteredProjects,
    filteredUnownedWorkspaces,
    hasProjectsBeforeFilter,
    pinnedKeys,
  };
}

type SidebarFilteredData = ReturnType<typeof useSidebarFilteredData>;

function usePublishKnownKeys(
  { knownKeysStore }: SidebarModelStores,
  placements: readonly SidebarWorkspacePlacement[],
): void {
  useIsomorphicLayoutEffect(() => {
    const keys = new Set(placements.map((placement) => placement.workspaceKey));
    knownKeysStore.publish(keys, areStringSetsEqual);
  }, [knownKeysStore, placements]);
}

/**
 * Mounted while the visual sidebar is active (docked or settled overlay), or during cold-hidden
 * startup until the first loaded snapshot has been committed.
 * Owns structural placement, live entries, badges, icons, and host capabilities, publishing
 * structurally shared immutable snapshots. Unmounting detaches all subscriptions while leaving
 * the last committed snapshot intact so the retained native view keeps its geometry, scroll
 * range, and gesture host with zero offscreen work.
 */
function SidebarVisualProducer({
  stores,
  demandEnabled,
}: {
  stores: SidebarModelStores;
  demandEnabled: boolean;
}) {
  const queryClient = useContext(QueryClientContext);
  const data = useSidebarFilteredData({
    entriesEnabled: true,
    demandEnabled,
    initialPreviousEntries: stores.viewEntriesStore.getSnapshot(),
  });
  usePublishKnownKeys(stores, data.list.workspacePlacements);
  const shouldShowHostLabels = shouldShowSidebarHostLabels({
    projects: data.filteredProjects,
    unownedWorkspaces: data.filteredUnownedWorkspaces,
  });
  const shouldShowViewHostLabels = shouldShowSidebarHostLabels(data.list);
  const projectIconTargets = useMemo(
    () => resolveSidebarProjectIconTargets(data.list.projects),
    [data.list.projects],
  );

  if (queryClient) {
    return (
      <SidebarVisualProducerWithQuery
        stores={stores}
        data={data}
        queryClient={queryClient}
        shouldShowHostLabels={shouldShowHostLabels}
        shouldShowViewHostLabels={shouldShowViewHostLabels}
        projectIconTargets={projectIconTargets}
      />
    );
  }

  return (
    <SidebarVisualProducerCore
      stores={stores}
      data={data}
      badges={EMPTY_BADGES}
      viewBadges={EMPTY_BADGES}
      icons={EMPTY_ICONS}
    />
  );
}

function SidebarVisualProducerWithQuery({
  stores,
  data,
  queryClient,
  shouldShowHostLabels,
  shouldShowViewHostLabels,
  projectIconTargets,
}: {
  stores: SidebarModelStores;
  data: SidebarFilteredData;
  queryClient: QueryClient;
  shouldShowHostLabels: boolean;
  shouldShowViewHostLabels: boolean;
  projectIconTargets: ReturnType<typeof resolveSidebarProjectIconTargets>;
}) {
  const rowItems = useSidebarRowItems();
  const badges = useHostBadges({ enabled: rowItems.host && shouldShowHostLabels });
  const viewBadges = useHostBadges({ enabled: rowItems.host && shouldShowViewHostLabels });
  const icons = useProjectIcons({ projects: projectIconTargets, queryClient });
  return (
    <SidebarVisualProducerCore
      stores={stores}
      data={data}
      badges={badges}
      viewBadges={viewBadges}
      icons={icons}
    />
  );
}

/**
 * Always mounted inside `SidebarModelProvider` so active workspace selection stays live even when
 * the mobile drawer is closed (`active === false`). Isolates Expo Router context changes behind
 * `selectionStore`'s keyed subscriptions so switching workspaces wakes strictly the 2 affected
 * rows (and any collapsed/truncated section whose hidden set contains old or new selection).
 */
function SidebarSelectionSync({ stores }: { stores: SidebarModelStores }): null {
  const selected = useSidebarSelectedWorkspace();
  const selectionEnabled = useSidebarWorkspaceHighlightEnabled();
  const groupMode = useSidebarViewStore((state) => state.groupMode);
  const effective = useMemo(
    () => resolveEffectiveSidebarSelection({ selected, selectionEnabled, groupMode }),
    [groupMode, selected, selectionEnabled],
  );
  const openChatRowKey = useOpenChatRowKey(effective);

  useIsomorphicLayoutEffect(() => {
    stores.selectionStore.publish({ raw: selected, effective, openChatRowKey });
  }, [effective, openChatRowKey, selected, stores]);

  return null;
}

function SidebarVisualProducerCore({
  stores,
  data,
  badges,
  viewBadges,
  icons,
}: {
  stores: SidebarModelStores;
  data: SidebarFilteredData;
  badges: ReadonlyMap<string, HostBadgeModel>;
  viewBadges: ReadonlyMap<string, HostBadgeModel>;
  icons: ReadonlyMap<string, string | null>;
}): null {
  const { t } = useTranslation();

  const hosts = useHosts();
  const expandedState = useSyncExternalStore(
    stores.expandedStore.subscribe,
    stores.expandedStore.getSnapshot,
    stores.expandedStore.getSnapshot,
  );

  const arrangementBucket = arrangementBucketFor(data.groupMode);
  const arrangementChanged =
    expandedState.bucket !== null && expandedState.bucket !== arrangementBucket;
  const effectiveExpanded = arrangementChanged ? EMPTY_STRING_SET : expandedState.keys;
  const effectiveScrollResetVersion = arrangementChanged
    ? expandedState.scrollResetVersion + 1
    : expandedState.scrollResetVersion;

  const allServerIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const allRelevantServerIds = useMemo(() => {
    const set = new Set(allServerIds);
    for (const workspace of data.list.unownedWorkspaces) {
      set.add(workspace.serverId);
    }
    return [...set];
  }, [allServerIds, data.list.unownedWorkspaces]);

  const connectionStatusByServerId = useHostRuntimeConnectionStatuses(allRelevantServerIds);
  const connected = useMemo(() => {
    const online = new Set<string>();
    for (const serverId of allRelevantServerIds) {
      if (connectionStatusByServerId.get(serverId) === "online") {
        online.add(serverId);
      }
    }
    return online;
  }, [allRelevantServerIds, connectionStatusByServerId]);

  const supportsMultiplicityByServerId = useHostFeatureMap(
    allRelevantServerIds,
    "workspaceMultiplicity",
  );
  const supportsNoProjectByServerId = useHostFeatureMap(
    allRelevantServerIds,
    "projectlessWorkspaces",
  );
  const supportsPinningByServerId = useHostFeatureMap(allRelevantServerIds, "workspacePinning");

  const capabilities = useMemo(() => {
    const map = new Map<string, HostSidebarCapabilities>();
    for (const serverId of allRelevantServerIds) {
      map.set(serverId, {
        workspaceMultiplicity: supportsMultiplicityByServerId.get(serverId) === true,
        projectlessWorkspaces: supportsNoProjectByServerId.get(serverId) === true,
      });
    }
    return map;
  }, [allRelevantServerIds, supportsMultiplicityByServerId, supportsNoProjectByServerId]);

  const pinning = useMemo(() => {
    const set = new Set<string>();
    for (const serverId of allRelevantServerIds) {
      if (supportsPinningByServerId.get(serverId) === true) {
        set.add(serverId);
      }
    }
    return set;
  }, [allRelevantServerIds, supportsPinningByServerId]);

  const sidebarFilterEmpty =
    data.hasProjectsBeforeFilter &&
    data.filteredProjects.length === 0 &&
    data.filteredUnownedWorkspaces.length === 0;
  const hasActiveFilter =
    data.hasActiveHostFilter || data.hasActiveProjectFilter || data.hasActiveLabelFilter;

  const projection = useMemo(
    () =>
      buildSidebarProjection(
        {
          projects: data.filteredProjects,
          unownedWorkspaces: data.filteredUnownedWorkspaces,
          pinnedKeys: data.pinnedKeys,
          pinnedWorkspaceOrder: data.pinnedWorkspaceOrder,
          workspaceEntriesByKey: data.filteredWorkspaceEntriesByKey,
          projectNamesByViewKey: data.list.projectNamesByViewKey,
          groupMode: data.groupMode,
          workspaceSort: data.workspaceSort,
          workspaceSortSupported: data.list.workspaceSortSupported,
          pinnedCollapsed: data.pinnedCollapsed,
          workspacesCollapsed: data.workspacesCollapsed,
          collapsedProjectKeys: data.collapsedProjectKeys,
          collapsedWorkspaceGroupKeys: data.collapsedWorkspaceGroupKeys,
          collapsedWorkspaceKeys: data.collapsedWorkspaceKeys,
          t,
          expanded: effectiveExpanded,
          badges,
          icons,
          pinning,
          allServerIds,
          connected,
          capabilities,
          hasActiveFilter,
          sidebarFilterEmpty,
          isInitialLoad: data.list.isInitialLoad,
        },
        stores.visualStore.getSnapshot().projection,
      ),
    [
      allServerIds,
      badges,
      capabilities,
      connected,
      data.collapsedProjectKeys,
      data.collapsedWorkspaceGroupKeys,
      data.collapsedWorkspaceKeys,
      data.filteredProjects,
      data.filteredUnownedWorkspaces,
      data.filteredWorkspaceEntriesByKey,
      data.groupMode,
      data.list.isInitialLoad,
      data.list.projectNamesByViewKey,
      data.list.workspaceSortSupported,
      data.pinnedCollapsed,
      data.pinnedKeys,
      data.pinnedWorkspaceOrder,
      data.workspaceSort,
      data.workspacesCollapsed,
      effectiveExpanded,
      hasActiveFilter,
      icons,
      pinning,
      sidebarFilterEmpty,
      stores.visualStore,
      t,
    ],
  );

  const viewSnapshot = useMemo<SidebarViewSnapshot>(
    () => ({
      projects: data.list.projects,
      unownedWorkspaces: data.list.unownedWorkspaces,
      icons,
      badges: viewBadges,
      pinning,
      connected,
      capabilities,
      allServerIds,
    }),
    [
      allServerIds,
      capabilities,
      connected,
      data.list.projects,
      data.list.unownedWorkspaces,
      icons,
      pinning,
      viewBadges,
    ],
  );

  useIsomorphicLayoutEffect(() => {
    stores.commitArrangementBucket(arrangementBucket);
    stores.entriesStore.publish(data.filteredWorkspaceEntriesByKey);
    stores.viewStore.publish(viewSnapshot);
    stores.viewEntriesStore.publish(data.workspaceEntriesByKey);
    stores.displayStore.publish(
      {
        allProjects: data.list.projects,
        resolvedLabelFilter: data.resolvedLabelFilter,
        resolvedProjectFilters: data.resolvedProjectFilters,
        workspaceSortSupported: data.list.workspaceSortSupported,
      },
      areDisplayModelsEqual,
    );
    stores.shortcutStore.publishList(projection.shortcuts);
    stores.listMetaStore.publish(
      {
        entriesStore: stores.entriesStore,
        viewEntriesStore: stores.viewEntriesStore,
        isInitialLoad: data.list.isInitialLoad,
        isRevalidating: data.list.isRevalidating,
        refreshAll: data.list.refreshAll,
      },
      areListMetasEqual,
    );
    stores.visualStore.publish(
      {
        projection,
        scrollResetVersion: effectiveScrollResetVersion,
      },
      areVisualSnapshotsEqual,
    );
    if (data.list.allCachedDirectoriesSettled) {
      stores.primedStore.publish(data.list.registeredHostIdsKey);
    }
  }, [
    arrangementBucket,
    data.filteredWorkspaceEntriesByKey,
    data.list.allCachedDirectoriesSettled,
    data.list.isInitialLoad,
    data.list.isRevalidating,
    data.list.projects,
    data.list.refreshAll,
    data.list.registeredHostIdsKey,
    data.list.workspaceSortSupported,
    data.resolvedLabelFilter,
    data.resolvedProjectFilters,
    data.workspaceEntriesByKey,
    effectiveScrollResetVersion,
    projection,
    stores,
    viewSnapshot,
  ]);

  return null;
}

/**
 * Mounted ONLY while the sidebar is hidden AND hardware keyboard navigation is active.
 * Keeps `shortcutStore` live without waking the hidden visual list.
 */
function SidebarShortcutProducer({ stores }: { stores: SidebarModelStores }): null {
  const { t } = useTranslation();
  const data = useSidebarFilteredData({ entriesEnabled: false, demandEnabled: true });
  usePublishKnownKeys(stores, data.list.workspacePlacements);

  const { shortcuts } = useMemo(
    () =>
      buildSidebarShortcutsProjection(
        {
          projects: data.filteredProjects,
          unownedWorkspaces: data.filteredUnownedWorkspaces,
          pinnedKeys: data.pinnedKeys,
          pinnedWorkspaceOrder: data.pinnedWorkspaceOrder,
          workspaceEntriesByKey: data.filteredWorkspaceEntriesByKey,
          projectNamesByViewKey: data.list.projectNamesByViewKey,
          groupMode: data.groupMode,
          workspaceSort: data.workspaceSort,
          workspaceSortSupported: data.list.workspaceSortSupported,
          pinnedCollapsed: data.pinnedCollapsed,
          workspacesCollapsed: data.workspacesCollapsed,
          collapsedProjectKeys: data.collapsedProjectKeys,
          collapsedWorkspaceGroupKeys: data.collapsedWorkspaceGroupKeys,
          collapsedWorkspaceKeys: data.collapsedWorkspaceKeys,
          t,
        },
        stores.shortcutStore.getListModel(),
      ),
    [
      data.collapsedProjectKeys,
      data.collapsedWorkspaceGroupKeys,
      data.collapsedWorkspaceKeys,
      data.filteredProjects,
      data.filteredUnownedWorkspaces,
      data.filteredWorkspaceEntriesByKey,
      data.groupMode,
      data.list.projectNamesByViewKey,
      data.list.workspaceSortSupported,
      data.pinnedCollapsed,
      data.pinnedKeys,
      data.pinnedWorkspaceOrder,
      data.workspaceSort,
      data.workspacesCollapsed,
      stores.shortcutStore,
      t,
    ],
  );

  useIsomorphicLayoutEffect(() => {
    stores.shortcutStore.publishList(shortcuts);
  }, [shortcuts, stores]);

  return null;
}

function getRegisteredHostIdsKey(): string {
  return formatRegisteredHostIdsKey(getHostRuntimeStore().getHosts());
}

function subscribeRegisteredHostIdsKey(onStoreChange: () => void): () => void {
  return getHostRuntimeStore().subscribeHostList(onStoreChange);
}

export function SidebarModelProvider({
  active,
  keyboardNavigationActive = false,
  children,
}: {
  active?: boolean;
  keyboardNavigationActive?: boolean;
  children: ReactNode;
}) {
  const [stores] = useState(createSidebarModelStores);
  const visualActive = active !== false;
  const hostIdsKey = useSyncExternalStore(
    subscribeRegisteredHostIdsKey,
    getRegisteredHostIdsKey,
    getRegisteredHostIdsKey,
  );
  const primedHostIdsKey = useSyncExternalStore(
    stores.primedStore.subscribe,
    stores.primedStore.getSnapshot,
    stores.primedStore.getSnapshot,
  );
  const primed = primedHostIdsKey === hostIdsKey;
  const shouldMountVisualProducer = visualActive || !primed;
  const shortcutOnlyActive = !shouldMountVisualProducer && keyboardNavigationActive;

  return (
    <SidebarModelStoresContext.Provider value={stores}>
      <SidebarSelectionSync stores={stores} />
      {shouldMountVisualProducer ? (
        <SidebarVisualProducer
          stores={stores}
          demandEnabled={visualActive || keyboardNavigationActive}
        />
      ) : null}
      {shortcutOnlyActive ? <SidebarShortcutProducer stores={stores} /> : null}
      {children}
    </SidebarModelStoresContext.Provider>
  );
}

export function useSidebarModelStores(): SidebarModelStores {
  const stores = useContext(SidebarModelStoresContext);
  if (!stores) throw new Error("SidebarModelProvider is required");
  return stores;
}

/**
 * Captures the enclosing `SidebarModelProvider` context into an opaque wrapper function so a
 * portaled trigger (e.g. `VerticalBarSlot`) can re-provide it without exposing backing stores.
 */
export function useSidebarModelPortalBridge(): (children: ReactNode) => ReactNode {
  const stores = useSidebarModelStores();
  return useCallback(
    (children: ReactNode) => (
      <SidebarModelStoresContext.Provider value={stores}>
        {children}
      </SidebarModelStoresContext.Provider>
    ),
    [stores],
  );
}

export function useSidebarModel(): SidebarModel {
  const stores = useSidebarModelStores();
  return useSyncExternalStore(
    stores.shortcutStore.subscribe,
    stores.shortcutStore.getSnapshot,
    stores.shortcutStore.getSnapshot,
  );
}

export function useSidebarDisplayModel(): SidebarDisplayModel {
  const stores = useSidebarModelStores();
  return useSyncExternalStore(
    stores.displayStore.subscribe,
    stores.displayStore.getSnapshot,
    stores.displayStore.getSnapshot,
  );
}

export function useSidebarListMeta(): SidebarListMeta {
  const stores = useSidebarModelStores();
  return useSyncExternalStore(
    stores.listMetaStore.subscribe,
    stores.listMetaStore.getSnapshot,
    stores.listMetaStore.getSnapshot,
  );
}

export function useSidebarVisualSnapshot(): SidebarVisualSnapshot {
  const stores = useSidebarModelStores();
  return useSyncExternalStore(
    stores.visualStore.subscribe,
    stores.visualStore.getSnapshot,
    stores.visualStore.getSnapshot,
  );
}

const NOOP_SUBSCRIBE = () => NOOP;
const GET_EMPTY_ENTRIES = () => EMPTY_WORKSPACE_ENTRIES;

function useEntry(
  entriesStore: SidebarEntriesStore,
  workspaceKey: string,
): SidebarWorkspaceEntry | undefined {
  const subscribe = useCallback(
    (listener: () => void) => entriesStore.subscribeKey(workspaceKey, listener),
    [entriesStore, workspaceKey],
  );
  const getSnapshot = useCallback(
    () => entriesStore.getEntry(workspaceKey),
    [entriesStore, workspaceKey],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useSidebarWorkspaceEntry(workspaceKey: string): SidebarWorkspaceEntry | undefined {
  return useEntry(useSidebarModelStores().entriesStore, workspaceKey);
}

export function useSidebarViewWorkspaceEntry(
  workspaceKey: string,
): SidebarWorkspaceEntry | undefined {
  return useEntry(useSidebarModelStores().viewEntriesStore, workspaceKey);
}

/** Renders the caller only when what it selects changes. */
export function useSidebarViewValue<T>(select: (snapshot: SidebarViewSnapshot) => T): T {
  const { viewStore } = useSidebarModelStores();
  const getSnapshot = () => select(viewStore.getSnapshot());
  return useSyncExternalStore(viewStore.subscribe, getSnapshot, getSnapshot);
}

export function useSidebarKnownWorkspaceKeys(): ReadonlySet<string> {
  const { knownKeysStore } = useSidebarModelStores();
  return useSyncExternalStore(
    knownKeysStore.subscribe,
    knownKeysStore.getSnapshot,
    knownKeysStore.getSnapshot,
  );
}

type SelectionKeyReader = (store: SidebarSelectionStoreController) => string | null;
const readOpenRowKey: SelectionKeyReader = (store) => store.getOpenRowKey();
const readOpenWorkspaceKey: SelectionKeyReader = (store) => store.getEffectiveKey();

function useIsSelectionKey(key: string, readKey: SelectionKeyReader): boolean {
  const stores = useSidebarModelStores();
  const subscribe = useCallback(
    (listener: () => void) => stores.selectionStore.subscribeKey(key, listener),
    [stores, key],
  );
  const getSnapshot = useCallback(
    () => readKey(stores.selectionStore) === key,
    [stores, key, readKey],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Whether the row stands for what is open. False on a workspace while a chat's own row does. */
export function useIsSidebarRowSelected(rowKey: string): boolean {
  return useIsSelectionKey(rowKey, readOpenRowKey);
}

/** Whether the workspace is open, whichever row stands for it. */
export function useIsSidebarWorkspaceOpen(workspaceKey: string): boolean {
  return useIsSelectionKey(workspaceKey, readOpenWorkspaceKey);
}

/**
 * The selected row's key when it is one of `keys`. Subscribes to those keys alone, so no other
 * selection change renders the caller.
 */
export function useSelectedKeyAmong(keys: readonly string[]): string | null {
  return useSelectionKeyAmong(keys, readOpenRowKey);
}

/** The open workspace's key when it is one of `keys`, also while a chat's own row is selected. */
export function useOpenWorkspaceKeyAmong(keys: readonly string[]): string | null {
  return useSelectionKeyAmong(keys, readOpenWorkspaceKey);
}

function useSelectionKeyAmong(keys: readonly string[], readKey: SelectionKeyReader): string | null {
  const stores = useSidebarModelStores();
  const subscribe = useCallback(
    (listener: () => void) =>
      keys.length > 0 ? stores.selectionStore.subscribeKeys(keys, listener) : NOOP,
    [stores, keys],
  );
  const getSnapshot = useCallback(() => {
    if (keys.length === 0) return null;
    const activeKey = readKey(stores.selectionStore);
    return activeKey !== null && keys.includes(activeKey) ? activeKey : null;
  }, [stores, keys, readKey]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useSidebarRowShortcut(workspaceKey: string): number | null {
  const stores = useSidebarModelStores();
  const subscribe = useCallback(
    (listener: () => void) => {
      let unsubscribeShortcuts: (() => void) | null = null;
      const syncShortcutsSubscription = () => {
        const showing = useKeyboardShortcutsStore.getState().showShortcutBadges;
        if (showing && !unsubscribeShortcuts) {
          unsubscribeShortcuts = stores.shortcutStore.subscribe(listener);
        } else if (!showing && unsubscribeShortcuts) {
          unsubscribeShortcuts();
          unsubscribeShortcuts = null;
        }
      };
      syncShortcutsSubscription();
      const unsubscribeKeyboard = useKeyboardShortcutsStore.subscribe((state, prevState) => {
        if (state.showShortcutBadges === prevState.showShortcutBadges) return;
        syncShortcutsSubscription();
        listener();
      });
      return () => {
        unsubscribeKeyboard();
        unsubscribeShortcuts?.();
      };
    },
    [stores],
  );
  const getSnapshot = useCallback(
    () =>
      useKeyboardShortcutsStore.getState().showShortcutBadges
        ? (stores.shortcutStore
            .getSnapshot()
            .shortcutModel.shortcutIndexByWorkspaceKey.get(workspaceKey) ?? null)
        : null,
    [stores, workspaceKey],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useSidebarEntriesMap(
  entriesStore: SidebarEntriesStore,
  enabled = true,
): ReadonlyMap<string, SidebarWorkspaceEntry> {
  return useSyncExternalStore(
    enabled ? entriesStore.subscribeAll : NOOP_SUBSCRIBE,
    enabled ? entriesStore.getSnapshot : GET_EMPTY_ENTRIES,
    enabled ? entriesStore.getSnapshot : GET_EMPTY_ENTRIES,
  );
}
