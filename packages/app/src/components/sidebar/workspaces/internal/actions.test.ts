import { beforeEach, describe, expect, it } from "vitest";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { persistPinReorder, persistSectionReorder, toggleSidebarFold } from "./actions";

describe("sidebar workspaces actions", () => {
  beforeEach(() => {
    useSidebarOrderStore.setState({
      projectOrder: [],
      workspaceOrderByProject: {},
      pinnedWorkspaceOrder: [],
    });
    useSidebarCollapsedSectionsStore.setState({
      collapsedPinned: false,
      collapsedWorkspaces: false,
      collapsedProjectKeys: new Set(),
      collapsedWorkspaceGroupKeys: new Set(),
      collapsedWorkspaceKeys: new Set(),
    });
  });

  it("persists pin reorders while preserving hidden remainders and skipping no-op drops", () => {
    useSidebarOrderStore.setState({
      pinnedWorkspaceOrder: ["s1:a", "s1:hidden", "s1:b", "s1:c"],
    });

    // Dropping visible pins in the same relative order must not write.
    const untouched = useSidebarOrderStore.getState().pinnedWorkspaceOrder;
    expect(persistPinReorder(["s1:a", "s1:b"])).toBe(false);
    expect(useSidebarOrderStore.getState().pinnedWorkspaceOrder).toBe(untouched);

    // Reordering visible pins preserves the hidden remainder after the visible prefix.
    expect(persistPinReorder(["s1:b", "s1:a"])).toBe(true);
    expect(useSidebarOrderStore.getState().pinnedWorkspaceOrder).toEqual([
      "s1:b",
      "s1:a",
      "s1:hidden",
      "s1:c",
    ]);
  });

  it("persists project section reorders while preserving hidden projects and skipping no-op drops", () => {
    useSidebarOrderStore.setState({
      projectOrder: ["proj:a", "proj:filtered", "proj:b", "proj:c"],
    });

    const untouched = useSidebarOrderStore.getState().projectOrder;
    expect(persistSectionReorder({ kind: "projects" }, ["proj:a", "proj:b"])).toBe(false);
    expect(useSidebarOrderStore.getState().projectOrder).toBe(untouched);

    expect(persistSectionReorder({ kind: "projects" }, ["proj:b", "proj:a"])).toBe(true);
    expect(useSidebarOrderStore.getState().projectOrder).toEqual([
      "proj:b",
      "proj:a",
      "proj:filtered",
      "proj:c",
    ]);
  });

  it("toggles each fold kind against sidebar-collapsed-sections-store", () => {
    toggleSidebarFold({ kind: "pinned" });
    toggleSidebarFold({ kind: "workspaces" });
    toggleSidebarFold({ kind: "project", viewKey: "proj:alpha" });
    toggleSidebarFold({ kind: "group", key: "running" });
    toggleSidebarFold({ kind: "workspace", key: "s1:a" });

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.collapsedPinned).toBe(true);
    expect(state.collapsedWorkspaces).toBe(true);
    expect(state.collapsedProjectKeys.has("proj:alpha")).toBe(true);
    expect(state.collapsedWorkspaceGroupKeys.has("running")).toBe(true);
    expect(state.collapsedWorkspaceKeys.has("s1:a")).toBe(true);
  });
});
