import { describe, expect, it } from "vitest";
import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";
import {
  buildWorkspaceTree,
  flattenUnfolded,
  layOutWorkspaceTree,
  type WorkspaceTreeItem,
  type WorkspaceTreeNode,
  type WorkspaceTreeRow,
} from "./workspace-tree";

/** "child<parent" names a workspace with a parent; "child" is one without. */
function workspaces(...specs: string[]): WorkspaceTreeItem[] {
  return specs.map((spec) => {
    const [workspaceKey = "", parentWorkspaceKey] = spec.split("<");
    return { workspaceKey, parentWorkspaceKey };
  });
}

function keys(items: readonly WorkspaceTreeItem[]): string[] {
  return items.map((item) => item.workspaceKey);
}

function treeLines(nodes: readonly WorkspaceTreeNode<WorkspaceTreeItem>[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${"  ".repeat(depth)}${node.item.workspaceKey}`,
    ...treeLines(node.children, depth + 1),
  ]);
}

function layOut(input: {
  items: WorkspaceTreeItem[];
  folded?: string[];
  statuses?: Record<string, SidebarStateBucket>;
}): WorkspaceTreeRow<WorkspaceTreeItem>[] {
  return layOutWorkspaceTree({
    items: input.items,
    foldedKeys: new Set(input.folded),
    getStatusBucket: (item) => input.statuses?.[item.workspaceKey] ?? "done",
  });
}

function rowLines(rows: readonly WorkspaceTreeRow<WorkspaceTreeItem>[]): string[] {
  return rows.map((row) => `${"  ".repeat(row.depth)}${row.item.workspaceKey}`);
}

describe("buildWorkspaceTree", () => {
  it("nests three levels and keeps the flat sequence among siblings", () => {
    const tree = buildWorkspaceTree(workspaces("top", "a<top", "a1<a", "b<top", "a2<a", "other"));

    expect(treeLines(tree)).toEqual(["top", "  a", "    a1", "    a2", "  b", "other"]);
  });

  it("nests a child that stands before its parent in the flat list", () => {
    expect(treeLines(buildWorkspaceTree(workspaces("child<top", "other", "top")))).toEqual([
      "other",
      "top",
      "  child",
    ]);
  });

  it("puts a child whose parent is not in the list at the top level", () => {
    expect(treeLines(buildWorkspaceTree(workspaces("child<gone", "grandchild<child")))).toEqual([
      "child",
      "  grandchild",
    ]);
  });

  it("puts the members of a parent loop at the top level and keeps rows nested under them", () => {
    expect(
      treeLines(buildWorkspaceTree(workspaces("under<a", "a<b", "b<a", "self<self", "deep<under"))),
    ).toEqual(["a", "  under", "    deep", "b", "self"]);
  });
});

describe("layOutWorkspaceTree", () => {
  it("lists the rows in tree order with their parents and depths", () => {
    const rows = layOut({ items: workspaces("child<top", "other", "top", "deep<child") });

    expect(rowLines(rows)).toEqual(["other", "top", "  child", "    deep"]);
    expect(rows.map((row) => row.parentKey)).toEqual([null, null, "top", "child"]);
    expect(rows.map((row) => row.hasChildren)).toEqual([false, true, true, false]);
  });

  it("hides every level under a fold and lists what it hides", () => {
    const [folded, other] = layOut({
      items: workspaces("p", "c<p", "g<c", "other"),
      folded: ["p", "c"],
    });

    expect(folded).toMatchObject({ depth: 0, hasChildren: true, folded: true });
    expect(keys(folded?.hiddenItems ?? [])).toEqual(["c", "g"]);
    expect(other).toMatchObject({ folded: false, hiddenItems: [] });
  });

  it("keeps an inner fold when the outer one opens", () => {
    const rows = layOut({ items: workspaces("p", "c<p", "g<c"), folded: ["c"] });

    expect(rowLines(rows)).toEqual(["p", "  c"]);
    expect(rows[1]).toMatchObject({ folded: true });
  });

  it("ignores a fold on a row without children", () => {
    expect(layOut({ items: workspaces("p"), folded: ["p"] })[0]).toMatchObject({
      hasChildren: false,
      folded: false,
    });
  });

  it("gives a row the most urgent status of its subtree, folded or not", () => {
    const items = workspaces("p", "c<p", "g<c", "d<p");
    const statuses = { p: "running", c: "done", g: "failed" } as const;

    expect(layOut({ items, statuses }).map((row) => row.statusBucket)).toEqual([
      "failed",
      "failed",
      "failed",
      "done",
    ]);
    expect(layOut({ items, statuses, folded: ["p"] })[0]?.statusBucket).toBe("failed");
  });
});

describe("flattenUnfolded", () => {
  it("walks the tree and skips rows under a folded parent", () => {
    const items = workspaces("child<top", "folded", "inner<folded", "top");

    expect(keys(flattenUnfolded(items, new Set(["folded"])))).toEqual(["folded", "top", "child"]);
    expect(keys(flattenUnfolded(items, new Set()))).toEqual(["folded", "inner", "top", "child"]);
  });
});
