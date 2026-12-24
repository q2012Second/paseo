import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";
import { aggregateSidebarStateBuckets } from "@/utils/sidebar-agent-state";

export interface WorkspaceTreeItem {
  workspaceKey: string;
  parentWorkspaceKey?: string;
}

export interface WorkspaceTreeNode<T> {
  item: T;
  children: WorkspaceTreeNode<T>[];
}

/** One line of a list that shows a tree. */
export interface WorkspaceTreeRow<T> {
  item: T;
  /** The item this one stands under, null at the top level. */
  parentKey: string | null;
  /** How many parents the item stands under. */
  depth: number;
  hasChildren: boolean;
  folded: boolean;
  /** The most urgent status of the item and all items under it. */
  statusBucket: SidebarStateBucket;
  /** The items that this row's fold hides, at every level. */
  hiddenItems: readonly T[];
}

const NO_ITEMS: readonly never[] = [];

function findParentLoopKeys<T extends WorkspaceTreeItem>(
  itemsByKey: ReadonlyMap<string, T>,
): Set<string> {
  const loopKeys = new Set<string>();
  const settledKeys = new Set<string>();
  for (const startKey of itemsByKey.keys()) {
    const path: string[] = [];
    const pathIndexByKey = new Map<string, number>();
    let current = itemsByKey.get(startKey);
    while (current && !settledKeys.has(current.workspaceKey)) {
      const loopStart = pathIndexByKey.get(current.workspaceKey);
      if (loopStart !== undefined) {
        for (const loopKey of path.slice(loopStart)) loopKeys.add(loopKey);
        break;
      }
      pathIndexByKey.set(current.workspaceKey, path.length);
      path.push(current.workspaceKey);
      current = current.parentWorkspaceKey ? itemsByKey.get(current.parentWorkspaceKey) : undefined;
    }
    for (const pathKey of path) settledKeys.add(pathKey);
  }
  return loopKeys;
}

/**
 * Nests each item under its parent. An item goes to the top level when its parent is not in
 * `items`, or when its parents form a loop: two clients can store one between them.
 */
export function buildWorkspaceTree<T extends WorkspaceTreeItem>(
  items: readonly T[],
): WorkspaceTreeNode<T>[] {
  const itemsByKey = new Map(items.map((item) => [item.workspaceKey, item]));
  const loopKeys = findParentLoopKeys(itemsByKey);
  const nodesByKey = new Map<string, WorkspaceTreeNode<T>>(
    items.map((item) => [item.workspaceKey, { item, children: [] }]),
  );
  const roots: WorkspaceTreeNode<T>[] = [];
  for (const node of nodesByKey.values()) {
    const { workspaceKey, parentWorkspaceKey } = node.item;
    const parent =
      parentWorkspaceKey && !loopKeys.has(workspaceKey)
        ? nodesByKey.get(parentWorkspaceKey)
        : undefined;
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

/** The rows of a tree top to bottom, without those under a folded parent. */
export function layOutWorkspaceTree<T extends WorkspaceTreeItem>({
  items,
  foldedKeys,
  getStatusBucket,
}: {
  items: readonly T[];
  foldedKeys: ReadonlySet<string>;
  getStatusBucket: (item: T) => SidebarStateBucket;
}): WorkspaceTreeRow<T>[] {
  function layOut(
    node: WorkspaceTreeNode<T>,
    parentKey: string | null,
    depth: number,
  ): WorkspaceTreeRow<T>[] {
    const { item, children } = node;
    const key = item.workspaceKey;
    const below = children.flatMap((child) => layOut(child, key, depth + 1));
    const folded = below.length > 0 && foldedKeys.has(key);
    const row: WorkspaceTreeRow<T> = {
      item,
      parentKey,
      depth,
      hasChildren: below.length > 0,
      folded,
      statusBucket: aggregateSidebarStateBuckets([
        getStatusBucket(item),
        ...below.map((child) => child.statusBucket),
      ]),
      hiddenItems: folded ? below.flatMap((child) => [child.item, ...child.hiddenItems]) : NO_ITEMS,
    };
    return folded ? [row] : [row, ...below];
  }

  return buildWorkspaceTree(items).flatMap((root) => layOut(root, null, 0));
}

/** The items of a tree top to bottom, without those under a folded parent. */
export function flattenUnfolded<T extends WorkspaceTreeItem>(
  items: readonly T[],
  foldedKeys: ReadonlySet<string>,
): T[] {
  return layOutWorkspaceTree({ items, foldedKeys, getStatusBucket: () => "done" }).map(
    (row) => row.item,
  );
}
