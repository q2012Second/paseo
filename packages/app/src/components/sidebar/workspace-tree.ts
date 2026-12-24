import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";
import { aggregateSidebarStateBuckets } from "@/utils/sidebar-agent-state";
import type { WorkspaceChats } from "@/utils/workspace-chats";
import { selectBaselineItems, type WorkspaceVisibilityPolicy } from "./sidebar-group-visibility";

export interface TreeWorkspace {
  serverId: string;
  workspaceKey: string;
  parentWorkspaceKey?: string;
}

export interface WorkspaceRowItem<W> {
  kind: "workspace";
  key: string;
  parentKey?: string;
  statusBucket: SidebarStateBucket;
  workspace: W;
}

export interface ChatRowItem {
  kind: "chat";
  key: string;
  parentKey: string;
  statusBucket: SidebarStateBucket;
  workspaceKey: string;
  agentId: string;
}

export type SidebarRowItem<W> = WorkspaceRowItem<W> | ChatRowItem;

export interface WorkspaceTreeNode<W> {
  item: SidebarRowItem<W>;
  children: WorkspaceTreeNode<W>[];
}

/** One line of a list that shows a tree. */
export interface WorkspaceTreeRow<W> {
  item: SidebarRowItem<W>;
  /** The item this one stands under, null at the top level. */
  parentKey: string | null;
  /** How many parents the item stands under. */
  depth: number;
  /** The items of both kinds under this one, at every level, hidden ones included. */
  descendantCount: number;
  /** An item under this one waits on the user. */
  descendantNeedsInput: boolean;
  folded: boolean;
  /** The most urgent status of the item and all items under it. */
  statusBucket: SidebarStateBucket;
  /** The items that this row's fold hides, at every level. */
  hiddenItems: readonly SidebarRowItem<W>[];
}

export interface SidebarRowItemsInput<W> {
  workspaces: readonly W[];
  /**
   * A placement can outrun its entry: a hidden sidebar, or one that waits for sessions, has none.
   * Such a row renders nothing, so it counts as Done and claims no slot past the limit.
   */
  getEntry: (
    workspace: W,
  ) => { statusBucket: SidebarStateBucket; chats: WorkspaceChats | null } | undefined;
  /** False for a list that shows its workspaces side by side. */
  nestWorkspaces: boolean;
}

const NO_ITEMS: readonly never[] = [];

export function chatRowKey(serverId: string, agentId: string): string {
  return `${serverId}:chat:${agentId}`;
}

/** Every row of a list, chats first: they stand above the workspaces with the same parent. */
export function buildSidebarRowItems<W extends TreeWorkspace>(
  input: SidebarRowItemsInput<W>,
): SidebarRowItem<W>[] {
  const chats = input.workspaces.flatMap((workspace) =>
    (input.getEntry(workspace)?.chats?.nested ?? []).map((chat): ChatRowItem => {
      const { serverId, workspaceKey } = workspace;
      const { agentId, parentAgentId, statusBucket } = chat;
      return {
        kind: "chat",
        key: chatRowKey(serverId, agentId),
        parentKey: parentAgentId ? chatRowKey(serverId, parentAgentId) : workspaceKey,
        statusBucket,
        workspaceKey,
        agentId,
      };
    }),
  );
  const workspaces = input.workspaces.map(
    (workspace): WorkspaceRowItem<W> => ({
      kind: "workspace",
      key: workspace.workspaceKey,
      parentKey: input.nestWorkspaces ? workspace.parentWorkspaceKey : undefined,
      statusBucket: input.getEntry(workspace)?.statusBucket ?? "done",
      workspace,
    }),
  );
  return [...chats, ...workspaces];
}

function findParentLoopKeys<W>(itemsByKey: ReadonlyMap<string, SidebarRowItem<W>>): Set<string> {
  const loopKeys = new Set<string>();
  const settledKeys = new Set<string>();
  for (const startKey of itemsByKey.keys()) {
    const path: string[] = [];
    const pathIndexByKey = new Map<string, number>();
    let current = itemsByKey.get(startKey);
    while (current && !settledKeys.has(current.key)) {
      const loopStart = pathIndexByKey.get(current.key);
      if (loopStart !== undefined) {
        for (const loopKey of path.slice(loopStart)) loopKeys.add(loopKey);
        break;
      }
      pathIndexByKey.set(current.key, path.length);
      path.push(current.key);
      current = current.parentKey ? itemsByKey.get(current.parentKey) : undefined;
    }
    for (const pathKey of path) settledKeys.add(pathKey);
  }
  return loopKeys;
}

/**
 * Nests each item under its parent. An item goes to the top level when its parent is not in
 * `items`, or when its parents form a loop: two clients can store one between them.
 */
export function buildWorkspaceTree<W>(items: readonly SidebarRowItem<W>[]): WorkspaceTreeNode<W>[] {
  const itemsByKey = new Map(items.map((item) => [item.key, item]));
  const loopKeys = findParentLoopKeys(itemsByKey);
  const nodesByKey = new Map<string, WorkspaceTreeNode<W>>(
    items.map((item) => [item.key, { item, children: [] }]),
  );
  const roots: WorkspaceTreeNode<W>[] = [];
  for (const node of nodesByKey.values()) {
    const { key, parentKey } = node.item;
    const parent = parentKey && !loopKeys.has(key) ? nodesByKey.get(parentKey) : undefined;
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

/** The rows of a tree top to bottom, without those under a folded parent. */
export function layOutWorkspaceTree<W>({
  items,
  foldedKeys,
}: {
  items: readonly SidebarRowItem<W>[];
  foldedKeys: ReadonlySet<string>;
}): WorkspaceTreeRow<W>[] {
  function layOut(
    node: WorkspaceTreeNode<W>,
    parentKey: string | null,
    depth: number,
  ): WorkspaceTreeRow<W>[] {
    const { item, children } = node;
    const below = children.flatMap((child) => layOut(child, item.key, depth + 1));
    const descendants = below.flatMap((child) => [child.item, ...child.hiddenItems]);
    const statusBelow = aggregateSidebarStateBuckets(below.map((child) => child.statusBucket));
    const folded = below.length > 0 && foldedKeys.has(item.key);
    const row: WorkspaceTreeRow<W> = {
      item,
      parentKey,
      depth,
      descendantCount: descendants.length,
      // The most urgent status of all, so no other one below can hide it.
      descendantNeedsInput: statusBelow === "needs_input",
      folded,
      statusBucket: aggregateSidebarStateBuckets([item.statusBucket, statusBelow]),
      hiddenItems: folded ? descendants : NO_ITEMS,
    };
    return folded ? [row] : [row, ...below];
  }

  return buildWorkspaceTree(items).flatMap((root) => layOut(root, null, 0));
}

/** The workspaces top to bottom as a tree, without those under a folded parent. */
export function flattenUnfolded<W extends TreeWorkspace>(
  workspaces: readonly W[],
  foldedKeys: ReadonlySet<string>,
): W[] {
  const items = buildSidebarRowItems({
    workspaces,
    getEntry: () => undefined,
    nestWorkspaces: true,
  });
  return layOutWorkspaceTree({ items, foldedKeys }).flatMap(({ item }) =>
    item.kind === "workspace" ? [item.workspace] : [],
  );
}

function groupChatRowsByWorkspace<W>(
  rows: readonly WorkspaceTreeRow<W>[],
): Map<string, WorkspaceTreeRow<W>[]> {
  const chatRowsByWorkspaceKey = new Map<string, WorkspaceTreeRow<W>[]>();
  for (const row of rows) {
    if (row.item.kind !== "chat") continue;
    const siblings = chatRowsByWorkspaceKey.get(row.item.workspaceKey);
    if (siblings) {
      siblings.push(row);
    } else {
      chatRowsByWorkspaceKey.set(row.item.workspaceKey, [row]);
    }
  }
  return chatRowsByWorkspaceKey;
}

export interface TreeRowLimits<W> {
  /** The rows above "Show more". */
  baseline: ReadonlySet<WorkspaceTreeRow<W>>;
  /** The chats that their own workspace's limit hides. */
  chatsPastLimit: ReadonlySet<WorkspaceTreeRow<W>>;
}

/** Each workspace limits its own chats: many of them must not push a workspace out. */
export function limitTreeRows<W>(
  rows: readonly WorkspaceTreeRow<W>[],
  limit: "workspaces" | "pinned",
): TreeRowLimits<W> {
  const statusPolicy: WorkspaceVisibilityPolicy<WorkspaceTreeRow<W>> = {
    kind: "workspaces",
    getStatusBucket: (row) => row.statusBucket,
  };
  const baseline = selectBaselineItems(
    rows.filter((row) => row.item.kind === "workspace"),
    limit === "pinned" ? { kind: "pinned" } : statusPolicy,
  );
  const baselineWorkspaceKeys = new Set(Array.from(baseline, (row) => row.item.key));
  const chatsPastLimit = new Set<WorkspaceTreeRow<W>>();
  for (const [workspaceKey, chatRows] of groupChatRowsByWorkspace(rows)) {
    const chatsInLimit = selectBaselineItems(chatRows, statusPolicy);
    for (const chatRow of chatRows) {
      if (!chatsInLimit.has(chatRow)) {
        chatsPastLimit.add(chatRow);
      } else if (baselineWorkspaceKeys.has(workspaceKey)) {
        baseline.add(chatRow);
      }
    }
  }
  return { baseline, chatsPastLimit };
}
