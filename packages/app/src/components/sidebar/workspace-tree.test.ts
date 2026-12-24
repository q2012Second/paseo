import { describe, expect, it } from "vitest";
import type { SidebarStateBucket } from "@/hooks/sidebar-workspaces-view-model";
import type { NestedChat } from "@/utils/workspace-chats";
import {
  buildSidebarRowItems,
  buildWorkspaceTree,
  flattenUnfolded,
  layOutWorkspaceTree,
  limitTreeRows,
  type SidebarRowItem,
  type TreeWorkspace,
  type WorkspaceTreeNode,
  type WorkspaceTreeRow,
} from "./workspace-tree";

type Statuses = Record<string, SidebarStateBucket>;

/** "child<parent" names a workspace with a parent; "child" is one without. */
function workspaces(...specs: string[]): TreeWorkspace[] {
  return specs.map((spec) => {
    const [workspaceKey = "", parentWorkspaceKey] = spec.split("<");
    return { serverId: "host-a", workspaceKey, parentWorkspaceKey };
  });
}

/** "child<parent" names a chat under another chat; "child" is one under its workspace. */
function nestedChats(specs: readonly string[], statuses: Statuses): NestedChat[] {
  return specs.map((spec) => {
    const [agentId = "", parentAgentId] = spec.split("<");
    return {
      agentId,
      title: agentId,
      parentAgentId: parentAgentId ?? null,
      statusBucket: statuses[agentId] ?? "done",
    };
  });
}

function rowItems(input: {
  workspaces: TreeWorkspace[];
  chats?: Record<string, string[]>;
  statuses?: Statuses;
  flat?: boolean;
}): SidebarRowItem<TreeWorkspace>[] {
  const statuses = input.statuses ?? {};
  return buildSidebarRowItems({
    workspaces: input.workspaces,
    nestWorkspaces: !input.flat,
    getEntry: ({ workspaceKey }) => {
      const specs = input.chats?.[workspaceKey];
      return {
        statusBucket: statuses[workspaceKey] ?? "done",
        chats: specs ? { mainAgentId: "main", nested: nestedChats(specs, statuses) } : null,
      };
    },
  });
}

/** A chat row reads "#chat", so it never looks like a workspace row. */
function rowName(item: SidebarRowItem<TreeWorkspace>): string {
  return item.kind === "chat" ? `#${item.agentId}` : item.workspace.workspaceKey;
}

function treeLines(nodes: readonly WorkspaceTreeNode<TreeWorkspace>[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${"  ".repeat(depth)}${rowName(node.item)}`,
    ...treeLines(node.children, depth + 1),
  ]);
}

function layOut(
  input: Parameters<typeof rowItems>[0] & { folded?: string[] },
): WorkspaceTreeRow<TreeWorkspace>[] {
  return layOutWorkspaceTree({ items: rowItems(input), foldedKeys: new Set(input.folded) });
}

function rowLines(rows: readonly WorkspaceTreeRow<TreeWorkspace>[]): string[] {
  return rows.map((row) => `${"  ".repeat(row.depth)}${rowName(row.item)}`);
}

describe("buildWorkspaceTree", () => {
  function lines(...specs: string[]): string[] {
    return treeLines(buildWorkspaceTree(rowItems({ workspaces: workspaces(...specs) })));
  }

  it("nests three levels and keeps the flat sequence among siblings", () => {
    expect(lines("top", "a<top", "a1<a", "b<top", "a2<a", "other")).toEqual([
      "top",
      "  a",
      "    a1",
      "    a2",
      "  b",
      "other",
    ]);
  });

  it("nests a child that stands before its parent in the flat list", () => {
    expect(lines("child<top", "other", "top")).toEqual(["other", "top", "  child"]);
  });

  it("puts a child whose parent is not in the list at the top level", () => {
    expect(lines("child<gone", "grandchild<child")).toEqual(["child", "  grandchild"]);
  });

  it("puts the members of a parent loop at the top level and keeps rows nested under them", () => {
    expect(lines("under<a", "a<b", "b<a", "self<self", "deep<under")).toEqual([
      "a",
      "  under",
      "    deep",
      "b",
      "self",
    ]);
  });

  const mixed = {
    workspaces: workspaces("top", "nested<top", "other"),
    chats: { top: ["second", "grandchild<first", "first"], nested: ["inner"] },
  };

  it("puts the chats of a workspace above the workspaces nested under it", () => {
    expect(treeLines(buildWorkspaceTree(rowItems(mixed)))).toEqual([
      "top",
      "  #second",
      "  #first",
      "    #grandchild",
      "  nested",
      "    #inner",
      "other",
    ]);
  });

  it("nests only the chats in a flat list", () => {
    expect(treeLines(buildWorkspaceTree(rowItems({ ...mixed, flat: true })))).toEqual([
      "top",
      "  #second",
      "  #first",
      "    #grandchild",
      "nested",
      "  #inner",
      "other",
    ]);
  });
});

describe("layOutWorkspaceTree", () => {
  it("lists the rows in tree order with their parents, depths and counts", () => {
    const rows = layOut({ workspaces: workspaces("child<top", "other", "top", "deep<child") });

    expect(rowLines(rows)).toEqual(["other", "top", "  child", "    deep"]);
    expect(rows.map((row) => row.parentKey)).toEqual([null, null, "top", "child"]);
    expect(rows.map((row) => row.descendantCount)).toEqual([0, 2, 1, 0]);
  });

  it("hides every level under a fold and lists what it hides", () => {
    const [folded, other] = layOut({
      workspaces: workspaces("p", "c<p", "g<c", "other"),
      chats: { c: ["chat"] },
      folded: ["p", "c"],
    });

    expect(folded).toMatchObject({ depth: 0, descendantCount: 3, folded: true });
    expect(folded?.hiddenItems.map(rowName)).toEqual(["c", "#chat", "g"]);
    expect(other).toMatchObject({ folded: false, hiddenItems: [] });
  });

  it("keeps an inner fold when the outer one opens", () => {
    const rows = layOut({ workspaces: workspaces("p", "c<p", "g<c"), folded: ["c"] });

    expect(rowLines(rows)).toEqual(["p", "  c"]);
    expect(rows[1]).toMatchObject({ folded: true });
  });

  it("ignores a fold on a row without children", () => {
    expect(layOut({ workspaces: workspaces("p"), folded: ["p"] })[0]).toMatchObject({
      descendantCount: 0,
      folded: false,
    });
  });

  it("gives a row the most urgent status of its subtree, folded or not", () => {
    const input = {
      workspaces: workspaces("p", "c<p", "g<c", "d<p"),
      statuses: { p: "running", c: "done", g: "failed" } as const,
    };

    expect(layOut(input).map((row) => row.statusBucket)).toEqual([
      "failed",
      "failed",
      "failed",
      "done",
    ]);
    expect(layOut({ ...input, folded: ["p"] })[0]?.statusBucket).toBe("failed");
  });

  it("marks the rows above one that waits on the user, and not that row itself", () => {
    const rows = layOut({
      workspaces: workspaces("p", "c<p", "d<p"),
      statuses: { c: "needs_input" },
    });

    expect(rows.map((row) => row.descendantNeedsInput)).toEqual([true, false, false]);
  });
});

describe("limitTreeRows", () => {
  const nineChats = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"];
  const eightWorkspaces = ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8"];

  function names(rows: ReadonlySet<WorkspaceTreeRow<TreeWorkspace>>): string[] {
    return Array.from(rows, (row) => rowName(row.item));
  }

  it("limits the chats of each workspace on their own, active ones past the limit included", () => {
    const rows = layOut({
      workspaces: workspaces("a", "b"),
      chats: { a: nineChats, b: ["only"] },
      statuses: { c9: "running" },
    });
    const { baseline, chatsPastLimit } = limitTreeRows(rows, "workspaces");

    expect(names(chatsPastLimit)).toEqual(["#c8"]);
    expect(names(baseline).sort()).toEqual(
      ["a", "b", "#only", ...nineChats.filter((id) => id !== "c8").map((id) => `#${id}`)].sort(),
    );
  });

  it("keeps the chats of a workspace past the limit out of the baseline", () => {
    const rows = layOut({ workspaces: workspaces(...eightWorkspaces), chats: { w8: ["a"] } });
    const { baseline, chatsPastLimit } = limitTreeRows(rows, "workspaces");

    expect(names(baseline)).toEqual(eightWorkspaces.slice(0, 7));
    expect(names(chatsPastLimit)).toEqual([]);
  });

  it("ignores the status in the pinned list", () => {
    const ids = Array.from({ length: 22 }, (_, index) => `w${index + 1}`);
    const rows = layOut({ workspaces: workspaces(...ids), statuses: { w22: "running" } });

    expect(names(limitTreeRows(rows, "pinned").baseline)).toEqual(ids.slice(0, 20));
  });
});

describe("flattenUnfolded", () => {
  it("walks the tree and skips workspaces under a folded parent", () => {
    const rows = workspaces("child<top", "folded", "inner<folded", "top");
    const keys = (folded: string[]) =>
      flattenUnfolded(rows, new Set(folded)).map((row) => row.workspaceKey);

    expect(keys(["folded"])).toEqual(["folded", "top", "child"]);
    expect(keys([])).toEqual(["folded", "inner", "top", "child"]);
  });
});
