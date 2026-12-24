import { useCallback, useMemo } from "react";
import { View } from "react-native";
import { findRowUnderFold } from "@/components/sidebar/sidebar-group-visibility";
import { useSidebarGroupReveal } from "@/components/sidebar/sidebar-list-scroll";
import type { SortableListRenderItemInfo } from "@/dnd";
import { useIsSidebarSelectionMode } from "@/sidebar-selection";
import { useSelectedKeyAmong } from "./model-provider";
import { SidebarChatRow } from "./sidebar-chat-row";
import { SidebarDragSequence } from "./sidebar-drag-sequence";
import type { SidebarSectionCallbacks } from "./sidebar-section";
import { SidebarWorkspaceRow } from "./sidebar-workspace-row";
import type { RowOrder, SidebarRowPlacement } from "./types";
import type { SidebarRowFold } from "./use-sidebar-row-fold";

const EMPTY_ROWS: readonly SidebarRowPlacement[] = [];
const rowKeyExtractor = (row: SidebarRowPlacement) => row.key;

type RowsByParent = ReadonlyMap<string | null, readonly SidebarRowPlacement[]>;

/** What every sibling list of one section shares. */
interface RowTreeContext {
  rowsByParent: RowsByParent;
  /** Null for a list that the user does not order by hand. Chats never drag. */
  order: RowOrder | null;
  callbacks: SidebarSectionCallbacks;
}

function groupRowsByParent(rows: readonly SidebarRowPlacement[]): RowsByParent {
  const rowKeys = new Set(rows.map(rowKeyExtractor));
  const rowsByParent = new Map<string | null, SidebarRowPlacement[]>();
  for (const row of rows) {
    const parentKey = row.nesting?.parentKey ?? null;
    // A parent without an entry has no row, and its children must still show.
    const groupKey = parentKey !== null && rowKeys.has(parentKey) ? parentKey : null;
    const siblings = rowsByParent.get(groupKey);
    if (siblings) {
      siblings.push(row);
    } else {
      rowsByParent.set(groupKey, [row]);
    }
  }
  return rowsByParent;
}

/** The rows of one section, each with the rows nested under it. */
export function SidebarRowTree({
  rows,
  order,
  testID,
  callbacks,
}: {
  rows: readonly SidebarRowPlacement[];
  order: RowOrder | null;
  /** Names the drag list. */
  testID?: string;
  callbacks: SidebarSectionCallbacks;
}) {
  const tree = useMemo<RowTreeContext>(
    () => ({ rowsByParent: groupRowsByParent(rows), order, callbacks }),
    [rows, order, callbacks],
  );
  return <SiblingRows parentKey={null} tree={tree} testID={testID} />;
}

/**
 * The rows that share one parent, chats first. Its workspaces are a list of their own, so a drag
 * stays among siblings and a parent takes its children along.
 */
function SiblingRows({
  parentKey,
  tree,
  testID,
}: {
  parentKey: string | null;
  tree: RowTreeContext;
  testID?: string;
}) {
  const siblings = tree.rowsByParent.get(parentKey) ?? EMPTY_ROWS;
  const chats = useMemo(() => siblings.filter((row) => row.chat), [siblings]);
  const workspaces = useMemo(() => siblings.filter((row) => !row.chat), [siblings]);
  if (tree.order === null) {
    return siblings.map((row) => <RowBranch key={row.key} row={row} tree={tree} />);
  }
  return (
    <>
      {chats.map((row) => (
        <RowBranch key={row.key} row={row} tree={tree} />
      ))}
      {workspaces.length > 0 ? (
        <DraggableSiblings siblings={workspaces} order={tree.order} tree={tree} testID={testID} />
      ) : null}
    </>
  );
}

function DraggableSiblings({
  siblings,
  order,
  tree,
  testID,
}: {
  siblings: readonly SidebarRowPlacement[];
  order: RowOrder;
  tree: RowTreeContext;
  testID?: string;
}) {
  const { onReorderRows, parentGestureRef } = tree.callbacks;
  const isSelectionMode = useIsSidebarSelectionMode();
  const renderSibling = useCallback(
    ({ item, isDragging }: SortableListRenderItemInfo<SidebarRowPlacement>) => (
      <RowBranch row={item} tree={tree} draggable={!isSelectionMode} isDragging={isDragging} />
    ),
    [isSelectionMode, tree],
  );
  const handleReorderKeys = useCallback(
    (keys: string[]) => {
      onReorderRows(order, keys);
    },
    [onReorderRows, order],
  );
  return (
    <SidebarDragSequence
      items={siblings}
      keyExtractor={rowKeyExtractor}
      renderItem={renderSibling}
      onReorderKeys={handleReorderKeys}
      disabled={isSelectionMode}
      testID={testID}
      parentGestureRef={parentGestureRef}
    />
  );
}

/** The open row when this row's fold hides it. */
function usePeekingRow(row: SidebarRowPlacement): SidebarRowPlacement | null {
  const hiddenRows = row.nesting?.hiddenRows ?? EMPTY_ROWS;
  const hiddenKeys = useMemo(() => hiddenRows.map(rowKeyExtractor), [hiddenRows]);
  const openKey = useSelectedKeyAmong(hiddenKeys);
  return findRowUnderFold([row], openKey);
}

function PeekingRow({
  row,
  depth,
  onToggleWorkspacePin,
}: {
  row: SidebarRowPlacement;
  depth: number;
  onToggleWorkspacePin: SidebarSectionCallbacks["onToggleWorkspacePin"];
}) {
  if (row.chat) {
    return <SidebarChatRow key={row.key} rowKey={row.key} rowChat={row.chat} depth={depth} />;
  }
  return (
    <SidebarWorkspaceRow
      key={row.key}
      row={row}
      onToggleWorkspacePin={onToggleWorkspacePin}
      depth={depth}
    />
  );
}

/** A row and the rows nested under it. */
function RowBranch({
  row,
  tree,
  draggable = false,
  isDragging = false,
}: {
  row: SidebarRowPlacement;
  tree: RowTreeContext;
  draggable?: boolean;
  isDragging?: boolean;
}) {
  const { onToggleFold, onToggleWorkspacePin } = tree.callbacks;
  const depth = row.nesting?.depth ?? 0;
  const count = row.nesting?.descendantCount ?? 0;
  const needsInput = row.nesting?.descendantNeedsInput ?? false;
  const folded = row.nesting?.folded ?? false;
  const statusBucket = row.nesting?.foldedStatusBucket;
  const { ref, onLayout, expanding } = useSidebarGroupReveal();
  const peek = usePeekingRow(row);
  const handleToggleFold = useCallback(() => {
    if (folded) expanding();
    onToggleFold({ kind: "workspace", key: row.key });
  }, [folded, expanding, onToggleFold, row.key]);
  // The row compares it by identity.
  const fold = useMemo<SidebarRowFold | undefined>(
    () =>
      count > 0
        ? { folded, count, needsInput, statusBucket, onToggle: handleToggleFold }
        : undefined,
    [count, folded, needsInput, statusBucket, handleToggleFold],
  );
  // The drag preview is a second copy of this branch: its rows need no drag list of their own.
  const childTree = useMemo(
    () => (isDragging ? { ...tree, order: null } : tree),
    [isDragging, tree],
  );
  return (
    <View ref={ref} onLayout={onLayout} collapsable={false}>
      {row.chat ? (
        <SidebarChatRow rowKey={row.key} rowChat={row.chat} depth={depth} fold={fold} />
      ) : (
        <SidebarWorkspaceRow
          row={row}
          onToggleWorkspacePin={onToggleWorkspacePin}
          depth={depth}
          fold={fold}
          draggable={draggable}
          isDragging={isDragging}
        />
      )}
      {peek ? (
        <PeekingRow row={peek} depth={depth + 1} onToggleWorkspacePin={onToggleWorkspacePin} />
      ) : null}
      {tree.rowsByParent.has(row.key) ? (
        <View testID={`sidebar-workspace-children-${row.key}`}>
          <SiblingRows parentKey={row.key} tree={childTree} />
        </View>
      ) : null}
    </View>
  );
}
