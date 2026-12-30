import { chatRowKey } from "@/components/sidebar/workspace-tree";
import type { WorkspaceSwitchCommand } from "@/mobile-panels/switch-cover";
import { getPaneAgentId } from "@/plugins/command-center/context";
import { useSessionStore } from "@/stores/session-store";
import { selectFocusedPaneId, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import type { WorkspaceChats } from "@/utils/workspace-chats";
import type { WorkspaceRef } from "./types";

/** "Mark as unread" takes the focus from a chat that stays on screen, so a parked focus counts. */
function readFocusedAgentId(
  state: ReturnType<typeof useWorkspaceLayoutStore.getState>,
  serverId: string,
  workspaceId: string,
): string | null {
  const workspaceKey = `${serverId}:${workspaceId}`;
  const layout = state.layoutByWorkspace[workspaceKey];
  return layout ? getPaneAgentId(layout, selectFocusedPaneId(state, workspaceKey)) : null;
}

/**
 * The row of the chat that the open workspace shows. Null when the workspace's own row stands for
 * it, or when the chat belongs to another workspace.
 */
export function useOpenChatRowKey(selection: WorkspaceRef | null): string | null {
  const serverId = selection?.serverId ?? null;
  const workspaceId = selection?.workspaceId ?? null;
  const agentId = useWorkspaceLayoutStore((state) =>
    serverId && workspaceId ? readFocusedAgentId(state, serverId, workspaceId) : null,
  );
  const hasOwnRow = useSessionStore((state) => {
    if (!serverId || !workspaceId || !agentId) return false;
    const chats = state.sessions[serverId]?.workspaceChats.get(workspaceId);
    return chats?.nested.some((chat) => chat.agentId === agentId) ?? false;
  });
  return hasOwnRow && serverId && agentId ? chatRowKey(serverId, agentId) : null;
}

/** The main chat when its tab closed and the chat was kept: no reconcile opens that tab again. */
function findHiddenMainAgentId(
  hiddenAgentIds: ReadonlySet<string> | undefined,
  workspace: WorkspaceRef,
  chats: WorkspaceChats | null,
): string | null {
  if (!hiddenAgentIds) return null;
  if (chats) return hiddenAgentIds.has(chats.mainAgentId) ? chats.mainAgentId : null;
  const session = useSessionStore.getState().sessions[workspace.serverId];
  for (const agentId of hiddenAgentIds) {
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    if (!agent || agent.archivedAt || agent.background) continue;
    if (agent.workspaceId === workspace.workspaceId) return agentId;
  }
  return null;
}

/**
 * Opens a workspace from its row. The row stands for the main chat, so it leads back there from a
 * chat that has a row of its own; with the tabs hidden nothing else does. It also brings back a
 * main chat whose tab closed.
 */
export function openSidebarWorkspace(input: {
  serverId: string;
  workspaceId: string;
  chats: WorkspaceChats | null;
  openWorkspace: WorkspaceSwitchCommand["openWorkspace"];
}): void {
  const { serverId, workspaceId, chats, openWorkspace } = input;
  const layoutState = useWorkspaceLayoutStore.getState();
  const hiddenMainAgentId = findHiddenMainAgentId(
    layoutState.hiddenAgentIdsByWorkspace[`${serverId}:${workspaceId}`],
    { serverId, workspaceId },
    chats,
  );
  if (hiddenMainAgentId) {
    navigateToAgent({ serverId, agentId: hiddenMainAgentId, asTab: true });
    return;
  }
  const focusedAgentId = readFocusedAgentId(layoutState, serverId, workspaceId);
  if (chats?.nested.some((chat) => chat.agentId === focusedAgentId)) {
    navigateToAgent({ serverId, agentId: chats.mainAgentId, asTab: true });
    return;
  }
  openWorkspace({ serverId, workspaceId });
}
