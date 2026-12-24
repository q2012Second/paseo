import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";

export interface WorkspaceVisibilityPolicy<T> {
  kind: "workspaces";
  getStatusBucket: (item: T) => SidebarStateBucket;
}

type CountedVisibilityPolicy<T> = { kind: "pinned" } | WorkspaceVisibilityPolicy<T>;

export type SidebarGroupVisibilityPolicy<T> =
  | CountedVisibilityPolicy<T>
  /** A list that picks its baseline itself, such as a tree. */
  | { kind: "baseline"; items: ReadonlySet<T> };

export type SidebarRowVisibility<Row, Order = unknown> =
  | {
      kind: "all";
      items: readonly Row[];
      order: Order | null;
      listTestID: string;
    }
  | {
      kind: "collapsed";
      /** Rows hidden under this collapsed header; if active, the matching row peeks as leading. */
      hiddenItems: readonly Row[];
      leadingListTestID?: string;
    }
  | {
      kind: "truncated";
      expanded: boolean;
      /** Full ordered rows in this section (shown when expanded or sole overflow is active). */
      allItems: readonly Row[];
      /** Baseline rows always visible above "Show more". */
      baselineItems: readonly Row[];
      /** Overflow rows hidden behind "Show more" unless expanded or active. Non-empty. */
      overflowItems: readonly Row[];
      order: Order | null;
      listTestID: string;
      moreTestID: string;
    };

export interface ResolvedSidebarRowVisibility<Row, Order = unknown> {
  leading: Row | null;
  items: readonly Row[];
  order: Order | null;
  listTestID: string | null;
  leadingListTestID?: string;
  more: { expanded: boolean; hiddenCount: number; testID: string } | null;
}

/** What the visibility rules read of a row. */
interface VisibilityRow<Row> {
  key: string;
  /** Present on a chat's row. Without it the row is a workspace's own. */
  chat?: { workspaceKey: string; pastLimit: boolean };
  /** `hiddenRows` are the rows that this row's fold hides. */
  nesting?: { parentKey: string | null; hiddenRows: readonly Row[] };
}

/** The row of `key` when the fold of one of `rows` hides it. */
export function findRowUnderFold<Row extends VisibilityRow<Row>>(
  rows: readonly Row[],
  key: string | null,
): Row | null {
  if (key === null) return null;
  for (const row of rows) {
    const hidden = row.nesting?.hiddenRows.find((candidate) => candidate.key === key);
    if (hidden) return hidden;
  }
  return null;
}

const EMPTY_ROWS: readonly never[] = [];

const EMPTY_RESOLVED_VISIBILITY: ResolvedSidebarRowVisibility<never, never> = {
  leading: null,
  items: EMPTY_ROWS,
  order: null,
  listTestID: null,
  more: null,
};

// A placement can outrun its entry: a retained sidebar that is inactive (compact layout with the
// sidebar closed) or still waiting for sessions keeps an empty entry map. A missing entry renders
// no row, so it counts as Done and claims no slot past the limit.
export function createWorkspaceVisibilityPolicy<T extends { workspaceKey: string }>(
  entriesByKey: ReadonlyMap<string, { statusBucket: SidebarStateBucket }>,
): WorkspaceVisibilityPolicy<T> {
  return {
    kind: "workspaces",
    getStatusBucket: (item) => entriesByKey.get(item.workspaceKey)?.statusBucket ?? "done",
  };
}

/** The items above "Show more": the first ones, and every workspace that is not Done. */
export function selectBaselineItems<T>(
  items: readonly T[],
  policy: CountedVisibilityPolicy<T>,
): Set<T> {
  const limit = policy.kind === "pinned" ? 20 : 7;
  return new Set(
    items.filter(
      (item, index) =>
        index < limit || (policy.kind === "workspaces" && policy.getStatusBucket(item) !== "done"),
    ),
  );
}

/**
 * Partitions a section's items once at projection time using the pinned (20) / workspace (7)
 * baseline cap and the non-`"done"` baseline exception, keeping selection independent so
 * highlight changes never force re-partitioning.
 */
export function partitionSidebarGroupRows<Item, Row, Order>(args: {
  items: readonly Item[];
  collapsed: boolean;
  expanded: boolean;
  policy: SidebarGroupVisibilityPolicy<Item>;
  toRow: (item: Item) => Row | null;
  order: Order | null;
  listTestID: string;
  moreTestID: string;
  leadingListTestID?: string;
}): SidebarRowVisibility<Row, Order> {
  const {
    items,
    collapsed,
    expanded,
    policy,
    toRow,
    order,
    listTestID,
    moreTestID,
    leadingListTestID,
  } = args;

  if (collapsed) {
    const hiddenItems: Row[] = [];
    for (const item of items) {
      const row = toRow(item);
      if (row) hiddenItems.push(row);
    }
    return {
      kind: "collapsed",
      hiddenItems: hiddenItems.length > 0 ? hiddenItems : EMPTY_ROWS,
      leadingListTestID,
    };
  }

  const baseline = policy.kind === "baseline" ? policy.items : selectBaselineItems(items, policy);
  const allItems: Row[] = [];
  const baselineItems: Row[] = [];
  const overflowItems: Row[] = [];

  for (const item of items) {
    const row = toRow(item);
    if (!row) continue;
    allItems.push(row);
    if (baseline.has(item)) {
      baselineItems.push(row);
    } else {
      overflowItems.push(row);
    }
  }

  if (overflowItems.length === 0) {
    return {
      kind: "all",
      items: allItems.length > 0 ? allItems : EMPTY_ROWS,
      order,
      listTestID,
    };
  }

  return {
    kind: "truncated",
    expanded,
    allItems,
    baselineItems,
    overflowItems,
    order,
    listTestID,
    moreTestID,
  };
}

/** The row that is the active one or hides it under its fold, and every row over that one. */
function collectActivePathKeys<Row extends VisibilityRow<Row>>(
  rows: readonly Row[],
  activeRowKey: string | null,
): ReadonlySet<string> {
  const pathKeys = new Set<string>();
  if (activeRowKey === null) return pathKeys;
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  let current: Row | undefined = rows.find(
    (row) => row.key === activeRowKey || findRowUnderFold([row], activeRowKey) !== null,
  );
  while (current && !pathKeys.has(current.key)) {
    pathKeys.add(current.key);
    const parentKey: string | null | undefined = current.nesting?.parentKey;
    current = parentKey ? rowsByKey.get(parentKey) : undefined;
  }
  return pathKeys;
}

function resolveTruncatedRows<Row extends VisibilityRow<Row>, Order>(
  rows: Extract<SidebarRowVisibility<Row, Order>, { kind: "truncated" }>,
  activeRowKey: string | null,
  activeWorkspaceKey: string | null,
): ResolvedSidebarRowVisibility<Row, Order> {
  const { allItems, overflowItems, expanded, order, listTestID, moreTestID } = rows;
  const overflowWorkspaces = overflowItems.filter((row) => !row.chat);
  const activeWorkspace = overflowWorkspaces.find((row) => row.key === activeWorkspaceKey) ?? null;
  // Alone past the limit, the active workspace takes one row either way, so it keeps its place.
  const keepsPlace = activeWorkspace !== null && overflowWorkspaces.length === 1;
  const hiddenWorkspaceKeys = new Set(keepsPlace ? [] : overflowWorkspaces.map((row) => row.key));
  const activePathKeys = collectActivePathKeys(allItems, activeRowKey);
  const hiddenItems = overflowItems.filter((row) =>
    row.chat
      ? hiddenWorkspaceKeys.has(row.chat.workspaceKey) ||
        (row.chat.pastLimit && !activePathKeys.has(row.key))
      : hiddenWorkspaceKeys.has(row.key),
  );
  const leadsFromOverflow = activeWorkspace !== null && !keepsPlace;
  const hiddenCount = hiddenItems.length - (leadsFromOverflow ? 1 : 0);
  const canToggle = hiddenCount > 0;
  if (expanded || !canToggle) {
    return {
      leading: null,
      items: allItems,
      order,
      listTestID,
      more: canToggle ? { expanded, hiddenCount, testID: moreTestID } : null,
    };
  }
  let items = rows.baselineItems;
  if (hiddenItems.length < overflowItems.length) {
    const hidden = new Set(hiddenItems);
    items = allItems.filter((row) => !hidden.has(row));
  }
  return {
    leading: leadsFromOverflow
      ? activeWorkspace
      : findRowUnderFold(overflowItems, activeWorkspaceKey),
    items,
    order,
    listTestID,
    more: { expanded: false, hiddenCount, testID: moreTestID },
  };
}

/**
 * Resolves a partitioned section's visible rows, collapsed peek, promoted overflow leader, and
 * "Show more" state against the active row without touching structural placement. An active row
 * under the fold of a visible row is not in the result: it peeks right under that row. With a
 * chat's row active, `activeWorkspaceKey` names the chat's workspace, which leads for it.
 */
export function resolveSidebarGroupVisibility<Row extends VisibilityRow<Row>, Order>(
  rows: SidebarRowVisibility<Row, Order> | null,
  activeRowKey: string | null,
  activeWorkspaceKey: string | null = activeRowKey,
): ResolvedSidebarRowVisibility<Row, Order> {
  if (rows === null) {
    return EMPTY_RESOLVED_VISIBILITY;
  }
  switch (rows.kind) {
    case "all":
      return {
        leading: null,
        items: rows.items,
        order: rows.order,
        listTestID: rows.listTestID,
        more: null,
      };
    case "collapsed": {
      const leading =
        activeWorkspaceKey !== null
          ? (rows.hiddenItems.find((row) => row.key === activeWorkspaceKey) ?? null)
          : null;
      return {
        leading,
        items: EMPTY_ROWS,
        order: null,
        listTestID: null,
        leadingListTestID: rows.leadingListTestID,
        more: null,
      };
    }
    case "truncated":
      return resolveTruncatedRows(rows, activeRowKey, activeWorkspaceKey);
  }
}
