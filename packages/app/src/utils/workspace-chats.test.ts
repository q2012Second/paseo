import { describe, expect, it } from "vitest";
import type { Agent } from "@/stores/session-store";
import { buildWorkspaceChatsIndex, type WorkspaceChats } from "./workspace-chats";

const workspaceId = "workspace-a";

/** `minute` orders the chats by age: a lower one is older. */
function agent(id: string, minute: number, overrides: Partial<Agent> = {}): Agent {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, minute));
  return {
    serverId: "host-a",
    id,
    provider: "codex",
    status: "idle",
    turn: { phase: "idle", cancellationRequestId: null },
    createdAt,
    updatedAt: createdAt,
    lastUserMessageAt: null,
    lastActivityAt: createdAt,
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    },
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    title: id,
    cwd: "/repo",
    workspaceId,
    model: null,
    parentAgentId: null,
    labels: {},
    ...overrides,
  };
}

function agentMap(...agents: Agent[]): Map<string, Agent> {
  return new Map(agents.map((item) => [item.id, item]));
}

/** The main chat first, then one "child<parent" per nested chat; no parent is the workspace row. */
function chatLines(chats: WorkspaceChats | undefined): string[] {
  if (!chats) return [];
  return [
    chats.mainAgentId,
    ...chats.nested.map((chat) =>
      chat.parentAgentId ? `${chat.agentId}<${chat.parentAgentId}` : chat.agentId,
    ),
  ];
}

function linesFor(...agents: Agent[]): string[] {
  return chatLines(buildWorkspaceChatsIndex(agentMap(...agents)).get(workspaceId));
}

describe("the chats of a workspace", () => {
  it("has no entry for a workspace with one chat", () => {
    expect(buildWorkspaceChatsIndex(agentMap(agent("main", 1))).size).toBe(0);
  });

  it("keeps the oldest root chat as the main chat and lists the others newest first", () => {
    expect(linesFor(agent("third", 3), agent("main", 1), agent("second", 2))).toEqual([
      "main",
      "third",
      "second",
    ]);
  });

  it("breaks a tie on the creation time by id", () => {
    expect(linesFor(agent("b", 1), agent("a", 1))).toEqual(["a", "b"]);
  });

  it("puts children of the main chat under the workspace row and a grandchild under its parent", () => {
    expect(
      linesFor(
        agent("main", 1),
        agent("child-1", 2, { parentAgentId: "main" }),
        agent("child-2", 3, { parentAgentId: "main" }),
        agent("grandchild", 4, { parentAgentId: "child-1" }),
      ),
    ).toEqual(["main", "grandchild<child-1", "child-2", "child-1"]);
  });

  it("leaves out background and archived chats and keeps the chats under them", () => {
    expect(
      linesFor(
        agent("main", 1),
        agent("background", 2, { background: true }),
        agent("archived", 3, { archivedAt: new Date("2026-02-01T00:00:00.000Z") }),
        agent("of-background", 4, { parentAgentId: "background" }),
        agent("of-archived", 5, { parentAgentId: "archived" }),
        agent("of-unknown", 6, { parentAgentId: "gone" }),
      ),
    ).toEqual(["main", "of-unknown", "of-archived", "of-background"]);
  });

  it("puts a chat whose parent is in another workspace under its own workspace row", () => {
    const index = buildWorkspaceChatsIndex(
      agentMap(
        agent("elsewhere", 1, { workspaceId: "workspace-b" }),
        agent("main", 2),
        agent("visitor", 3, { parentAgentId: "elsewhere" }),
      ),
    );

    expect(chatLines(index.get(workspaceId))).toEqual(["main", "visitor"]);
    expect(index.has("workspace-b")).toBe(false);
  });

  it("puts the members of a parent loop under the workspace row", () => {
    expect(
      linesFor(
        agent("a", 1, { parentAgentId: "b" }),
        agent("b", 2, { parentAgentId: "a" }),
        agent("under-a", 3, { parentAgentId: "a" }),
        agent("root", 4),
      ),
    ).toEqual(["root", "under-a<a", "b", "a"]);
  });

  it("takes the oldest chat as the main chat when every chat is in a loop", () => {
    expect(
      linesFor(agent("b", 2, { parentAgentId: "a" }), agent("a", 1, { parentAgentId: "b" })),
    ).toEqual(["a", "b"]);
  });

  it("takes the oldest chat as the main chat when every parent is gone", () => {
    expect(
      linesFor(
        agent("a", 1, { parentAgentId: "gone" }),
        agent("b", 2, { parentAgentId: "gone" }),
        agent("c", 3, { parentAgentId: "b" }),
      ),
    ).toEqual(["a", "c<b", "b"]);
  });
});

describe("the identity of the index", () => {
  const main = agent("main", 1);
  const child = agent("child", 2, { parentAgentId: "main" });
  const other = agent("other", 3);
  const elsewhere = agent("elsewhere", 1, { workspaceId: "workspace-b" });
  const elsewhereChild = agent("elsewhere-child", 2, {
    workspaceId: "workspace-b",
    parentAgentId: "elsewhere",
  });
  const agents = [main, child, other, elsewhere, elsewhereChild];

  it("keeps the map when no chat row changes", () => {
    const previous = buildWorkspaceChatsIndex(agentMap(...agents));
    const next = buildWorkspaceChatsIndex(
      agentMap(
        main,
        { ...child, updatedAt: new Date("2026-03-01T00:00:00.000Z"), currentModeId: "plan" },
        other,
        elsewhere,
        elsewhereChild,
      ),
      previous,
    );

    expect(next).toBe(previous);
  });

  it.each<[string, Agent]>([
    ["title", { ...child, title: "Renamed" }],
    ["status", { ...child, status: "error", requiresAttention: true, attentionReason: "error" }],
    ["parent", { ...child, parentAgentId: "other" }],
  ])("replaces only the entry of the workspace whose chat changes its %s", (_name, changed) => {
    const previous = buildWorkspaceChatsIndex(agentMap(...agents));
    const next = buildWorkspaceChatsIndex(
      agentMap(main, changed, other, elsewhere, elsewhereChild),
      previous,
    );

    expect(next).not.toBe(previous);
    expect(next.get(workspaceId)).not.toBe(previous.get(workspaceId));
    expect(next.get("workspace-b")).toBe(previous.get("workspace-b"));
  });

  it("drops the entry of a workspace whose last nested chat goes", () => {
    const previous = buildWorkspaceChatsIndex(agentMap(...agents));
    const next = buildWorkspaceChatsIndex(agentMap(main, child, other, elsewhere), previous);

    expect(next.has("workspace-b")).toBe(false);
    expect(next.get(workspaceId)).toBe(previous.get(workspaceId));
  });
});

describe("the status of a nested chat", () => {
  const finishedUnread = { requiresAttention: true, attentionReason: "finished" } as const;

  function statusOf(overrides: Partial<Agent>): string | undefined {
    const index = buildWorkspaceChatsIndex(
      agentMap(agent("main", 1), agent("nested", 2, overrides)),
    );
    return index.get(workspaceId)?.nested[0]?.statusBucket;
  }

  it.each<[string, Partial<Agent>, string]>([
    [
      "a pending permission",
      {
        pendingPermissions: [
          { id: "permission", provider: "codex", name: "shell", kind: "tool", input: {} },
        ],
      },
      "needs_input",
    ],
    [
      "an unread error",
      { status: "error", requiresAttention: true, attentionReason: "error" },
      "failed",
    ],
    [
      "an open turn",
      {
        status: "running",
        turn: { phase: "open", turnId: "turn", startedAt: null, cancellationRequestId: null },
      },
      "running",
    ],
    ["agents it waits on", { waitingOn: 2 }, "waiting"],
    ["an unread result, which its parent reads", finishedUnread, "done"],
  ])("follows %s of a child", (_name, overrides, expected) => {
    expect(statusOf({ ...overrides, parentAgentId: "main" })).toBe(expected);
  });

  it("keeps the unread result of a root chat", () => {
    expect(statusOf(finishedUnread)).toBe("attention");
  });
});
