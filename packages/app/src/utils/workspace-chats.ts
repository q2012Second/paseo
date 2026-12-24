import equal from "fast-deep-equal";
import type { Agent } from "@/stores/session-store";
import type { SidebarStateBucket } from "./sidebar-agent-state";
import { deriveWorkspaceAgentStatus } from "./workspace-agent-activity";

export interface NestedChat {
  agentId: string;
  title: string | null;
  /** The nested chat whose row this one sits under. Null: the workspace row. */
  parentAgentId: string | null;
  statusBucket: SidebarStateBucket;
}

export interface WorkspaceChats {
  /** The chat the workspace row stands for. */
  mainAgentId: string;
  /** Every other chat, newest first. */
  nested: readonly NestedChat[];
}

function compareByAge(left: Agent, right: Agent): number {
  const byTime = left.createdAt.getTime() - right.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return left.id < right.id ? -1 : 1;
}

function groupVisibleChats(agents: ReadonlyMap<string, Agent>): Map<string, Agent[]> {
  const chatsByWorkspaceId = new Map<string, Agent[]>();
  for (const agent of agents.values()) {
    if (agent.archivedAt || agent.background || !agent.workspaceId) continue;
    const chats = chatsByWorkspaceId.get(agent.workspaceId);
    if (chats) {
      chats.push(agent);
    } else {
      chatsByWorkspaceId.set(agent.workspaceId, [agent]);
    }
  }
  return chatsByWorkspaceId;
}

function findParent(chat: Agent, chatsById: ReadonlyMap<string, Agent>): Agent | undefined {
  return chat.parentAgentId ? chatsById.get(chat.parentAgentId) : undefined;
}

/** Two clients can label two chats as each other's parent. */
function isInParentLoop(chat: Agent, chatsById: ReadonlyMap<string, Agent>): boolean {
  const seenIds = new Set<string>();
  let current = findParent(chat, chatsById);
  while (current && !seenIds.has(current.id)) {
    if (current.id === chat.id) return true;
    seenIds.add(current.id);
    current = findParent(current, chatsById);
  }
  return false;
}

function buildWorkspaceChats(chats: readonly Agent[]): WorkspaceChats | null {
  if (chats.length < 2) return null;
  const chatsById = new Map(chats.map((chat) => [chat.id, chat]));
  const oldestFirst = chats.slice().sort(compareByAge);
  const main = oldestFirst.find((chat) => !findParent(chat, chatsById)) ?? oldestFirst[0];
  if (!main) return null;

  function toNestedChat(chat: Agent): NestedChat {
    const parent = findParent(chat, chatsById);
    const status = deriveWorkspaceAgentStatus(chat);
    const hasOwnParentRow = parent && parent.id !== main?.id && !isInParentLoop(chat, chatsById);
    return {
      agentId: chat.id,
      title: chat.title,
      parentAgentId: hasOwnParentRow ? parent.id : null,
      // The parent reads the result, so it does not wait for the user.
      statusBucket: parent && status === "attention" ? "done" : status,
    };
  }

  return {
    mainAgentId: main.id,
    nested: oldestFirst
      .filter((chat) => chat !== main)
      .sort((left, right) => compareByAge(right, left))
      .map(toNestedChat),
  };
}

/**
 * The chats of each workspace that has more than the one its row stands for. An unchanged entry
 * and an unchanged index keep their identity: agents update on every token.
 */
export function buildWorkspaceChatsIndex(
  agents: ReadonlyMap<string, Agent>,
  previous?: Map<string, WorkspaceChats>,
): Map<string, WorkspaceChats> {
  const index = new Map<string, WorkspaceChats>();
  let unchanged = true;
  for (const [workspaceId, visibleChats] of groupVisibleChats(agents)) {
    const chats = buildWorkspaceChats(visibleChats);
    if (!chats) continue;
    const previousChats = previous?.get(workspaceId);
    if (previousChats && equal(previousChats, chats)) {
      index.set(workspaceId, previousChats);
    } else {
      index.set(workspaceId, chats);
      unchanged = false;
    }
  }
  return previous && unchanged && previous.size === index.size ? previous : index;
}
