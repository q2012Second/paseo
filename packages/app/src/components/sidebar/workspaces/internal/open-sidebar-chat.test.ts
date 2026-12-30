/**
 * @vitest-environment jsdom
 */
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSwitchCommand } from "@/mobile-panels/switch-cover";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { useSessionStore, type Agent, type WorkspaceDescriptor } from "@/stores/session-store";
import {
  collectAllTabs,
  findPaneById,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { seedSessionWorkspaces } from "@/test/seed-session";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import { openSidebarWorkspace, useOpenChatRowKey } from "./open-sidebar-chat";

const serverId = "host-a";
const workspaceId = "workspace-a";
const workspaceKey = `${serverId}:${workspaceId}`;

const mainChat: WorkspaceTabTarget = { kind: "agent", agentId: "main" };
const nestedChat: WorkspaceTabTarget = { kind: "agent", agentId: "nested" };
const foreignChat: WorkspaceTabTarget = { kind: "agent", agentId: "foreign" };
const terminal: WorkspaceTabTarget = { kind: "terminal", terminalId: "terminal-1" };

const workspace: WorkspaceDescriptor = {
  createdAt: null,
  lastUserMessageAt: null,
  id: workspaceId,
  projectId: "project-a",
  projectDisplayName: "Project A",
  projectRootPath: "/repo",
  workspaceDirectory: "/repo",
  projectKind: "git",
  workspaceKind: "local_checkout",
  name: "main",
  status: "done",
  statusEnteredAt: null,
  archivingAt: null,
  diffStat: null,
  scripts: [],
};

function agent(id: string, parentAgentId: string | null): Agent {
  const createdAt = new Date(Date.UTC(2026, 0, 1));
  return {
    serverId,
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
    parentAgentId,
    labels: {},
  };
}

function focus(target: WorkspaceTabTarget): void {
  const layout = useWorkspaceLayoutStore.getState();
  const tabId = layout.openTab({ workspaceKey, target, intent: "reveal" });
  if (!tabId) throw new Error(`No tab opened for the ${target.kind} target`);
  layout.focusTab(workspaceKey, tabId);
}

/** "Mark as unread" does this, so that the workspace no longer counts as being viewed. */
function parkFocus(): void {
  useWorkspaceLayoutStore.getState().unfocusPane(workspaceKey);
}

function focusedTarget(): WorkspaceTabTarget | undefined {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey];
  const focusedTabId = findPaneById(layout.root, layout.focusedPaneId)?.focusedTabId;
  return collectAllTabs(layout.root).find((tab) => tab.tabId === focusedTabId)?.target;
}

function pressWorkspaceRow(
  openWorkspace: WorkspaceSwitchCommand["openWorkspace"] = navigateToWorkspace,
): void {
  const session = useSessionStore.getState().sessions[serverId];
  const chats = session.workspaceChats.get(workspaceId) ?? null;
  openSidebarWorkspace({ serverId, workspaceId, chats, openWorkspace });
}

function setAgents(...agents: Agent[]): void {
  useSessionStore
    .getState()
    .setAgents(serverId, new Map(agents.map((item) => [item.id, item] as const)));
}

/** What the close command does with the tab of an agent that a plugin keeps. */
function closeKeptMainChat(): void {
  focus(mainChat);
  const layout = useWorkspaceLayoutStore.getState();
  const tabs = collectAllTabs(layout.layoutByWorkspace[workspaceKey].root);
  const tab = tabs.find(({ target }) => target.kind === "agent" && target.agentId === "main");
  if (!tab) throw new Error("The main chat has no tab");
  layout.closeTabs(workspaceKey, [{ tabId: tab.tabId, unpinAgent: true, hideAgent: true }]);
}

function hiddenAgentIds(): string[] {
  return [...(useWorkspaceLayoutStore.getState().hiddenAgentIdsByWorkspace[workspaceKey] ?? [])];
}

beforeEach(async () => {
  await useWorkspaceLayoutStore.persist.rehydrate();
  const session = useSessionStore.getState();
  session.initializeSession(serverId, null as unknown as DaemonClient);
  seedSessionWorkspaces(serverId, new Map([[workspaceId, workspace]]));
  const agents = [agent("main", null), agent("nested", "main")];
  session.setAgents(serverId, new Map(agents.map((item) => [item.id, item])));
});

afterEach(() => {
  useWorkspaceLayoutStore.getState().purgeWorkspace(workspaceKey);
  useSessionStore.getState().clearSession(serverId);
});

describe("a press on a workspace row", () => {
  it("leads from a nested chat back to the main chat", () => {
    focus(nestedChat);
    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(mainChat);
  });

  it("leads from a nested chat back to the main chat after Mark as unread", () => {
    focus(nestedChat);
    parkFocus();
    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(mainChat);
  });

  it.each([
    { name: "the main chat", target: mainChat },
    { name: "a terminal", target: terminal },
  ])("keeps $name that the workspace shows", ({ target }) => {
    focus(nestedChat);
    focus(target);
    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(target);

    parkFocus();
    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(target);
  });

  it("brings back the only chat after its tab closed and the chat was kept", () => {
    setAgents(agent("main", null));
    closeKeptMainChat();
    expect(hiddenAgentIds()).toEqual(["main"]);

    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(mainChat);
    expect(hiddenAgentIds()).toEqual([]);
  });

  it("brings back a kept main chat from a terminal while a nested chat is present", () => {
    closeKeptMainChat();
    focus(terminal);

    pressWorkspaceRow();
    expect(focusedTarget()).toEqual(mainChat);
    expect(hiddenAgentIds()).toEqual([]);
  });

  it.each([
    { name: "archived", agents: [{ ...agent("main", null), archivedAt: new Date() }] },
    { name: "a background agent", agents: [{ ...agent("main", null), background: true }] },
    { name: "in another workspace", agents: [{ ...agent("main", null), workspaceId: "other" }] },
    { name: "unknown", agents: [] },
  ])("only opens the workspace when the hidden chat is $name", ({ agents }) => {
    closeKeptMainChat();
    setAgents(...agents);
    const openWorkspace = vi.fn<WorkspaceSwitchCommand["openWorkspace"]>();

    pressWorkspaceRow(openWorkspace);
    expect(openWorkspace.mock.calls).toEqual([[{ serverId, workspaceId }]]);
  });
});

describe("the row of the open chat", () => {
  const selection = { serverId, workspaceId };
  const nestedRowKey = `${serverId}:chat:nested`;

  it("stays the nested chat's after Mark as unread", () => {
    focus(nestedChat);
    const { result } = renderHook(() => useOpenChatRowKey(selection));
    expect(result.current).toBe(nestedRowKey);

    act(parkFocus);
    expect(result.current).toBe(nestedRowKey);
  });

  it.each([
    { name: "the main chat", target: mainChat },
    { name: "a terminal", target: terminal },
    { name: "a chat of another workspace", target: foreignChat },
  ])("is the workspace's own for $name", ({ target }) => {
    focus(target);
    const { result } = renderHook(() => useOpenChatRowKey(selection));
    expect(result.current).toBeNull();
  });
});
