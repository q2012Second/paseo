import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { hasVisibleOrderChanged, mergeWithRemainder } from "@/utils/sidebar-reorder";
import type { Fold, SectionOrder } from "./types";

export function toggleSidebarFold(fold: Fold): void {
  const collapsed = useSidebarCollapsedSectionsStore.getState();
  switch (fold.kind) {
    case "pinned":
      collapsed.togglePinnedCollapsed();
      break;
    case "workspaces":
      collapsed.toggleWorkspacesCollapsed();
      break;
    case "project":
      collapsed.toggleProjectCollapsed(fold.viewKey);
      break;
    case "group":
      collapsed.toggleWorkspaceGroupCollapsed(fold.key);
      break;
    case "workspace":
      collapsed.toggleWorkspaceCollapsed(fold.key);
      break;
  }
}

export function persistPinReorder(reorderedVisibleKeys: string[]): boolean {
  const orderStore = useSidebarOrderStore.getState();
  const currentOrder = orderStore.getPinnedWorkspaceOrder();
  if (!hasVisibleOrderChanged({ currentOrder, reorderedVisibleKeys })) return false;
  orderStore.setPinnedWorkspaceOrder(mergeWithRemainder({ currentOrder, reorderedVisibleKeys }));
  return true;
}

/**
 * Saves the order of a plugin view's projects. The projects that the view does not list keep the
 * places they have, so a view of a few projects does not send the others to the end.
 */
export function persistViewProjectReorder(reorderedKeys: readonly string[]): boolean {
  const listed = new Set(reorderedKeys);
  const next = [...reorderedKeys];
  const order = useSidebarOrderStore
    .getState()
    .getProjectOrder()
    .map((key) => (listed.has(key) ? (next.shift() ?? key) : key));
  return persistSectionReorder({ kind: "projects" }, [...order, ...next]);
}

export function persistSectionReorder(
  order: SectionOrder,
  reorderedVisibleKeys: string[],
): boolean {
  if (order.kind !== "projects") return false;
  const orderStore = useSidebarOrderStore.getState();
  const currentOrder = orderStore.getProjectOrder();
  if (!hasVisibleOrderChanged({ currentOrder, reorderedVisibleKeys })) return false;
  orderStore.setProjectOrder(mergeWithRemainder({ currentOrder, reorderedVisibleKeys }));
  return true;
}
