import { describe, expect, it } from "vitest";
import type { WorkspaceLayout } from "@/stores/workspace-layout-actions";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTab } from "@/workspace-tabs/model";
import type { UnsentRecording } from "./recordings";
import { recordingMeta } from "./store.contract";
import type { DictationRecordingScope } from "./types";
import {
  isRecordingHomeOpen,
  selectUnsentRecordings,
  type HomeAgent,
  type RecordingHomes,
} from "./visibility";

const HERE = { serverId: "server-a", scopeId: "this-agent" };

function unsent(id: string, scope: DictationRecordingScope): UnsentRecording {
  return { ...recordingMeta(id, scope), transcribing: false };
}

function workspaceKey(serverId: string, workspaceId = "workspace"): string {
  const key = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
  if (!key) throw new Error("Expected a workspace key");
  return key;
}

function layoutWith(...tabs: WorkspaceTab[]): WorkspaceLayout {
  const tabIds = tabs.map((tab) => tab.tabId);
  const pane = { id: "pane", tabIds, focusedTabId: tabIds[0] ?? null, tabs };
  return { root: { kind: "pane", pane }, focusedPaneId: "pane" };
}

function draftTab(tabId: string): WorkspaceTab {
  return { tabId, target: { kind: "draft", draftId: tabId }, createdAt: 0 };
}

function agentTab(agentId: string): WorkspaceTab {
  return { tabId: `tab-of-${agentId}`, target: { kind: "agent", agentId }, createdAt: 0 };
}

const PARENT = { parentAgentId: "open-agent" };

const homes: RecordingHomes = {
  sessions: {
    "server-a": {
      agents: new Map<string, HomeAgent>([
        ["open-agent", { archivedAt: null, workspaceId: "workspace" }],
        ["agent-in-gone-workspace", { archivedAt: null, workspaceId: "gone" }],
        ["archived-agent", { archivedAt: new Date(0) }],
        ["subagent-with-tab", PARENT],
        ["subagent-in-sheet", PARENT],
        ["closed-subagent", PARENT],
        ["subagent-open-on-other-host", PARENT],
        ["archived-subagent", { ...PARENT, archivedAt: new Date(0) }],
      ]),
      agentDetails: new Map([["cached-agent", {}]]),
      workspaces: new Map([["workspace", {}]]),
    },
  },
  layoutByWorkspace: {
    [workspaceKey("server-a")]: layoutWith(
      draftTab("open-draft"),
      agentTab("subagent-with-tab"),
      agentTab("archived-subagent"),
      agentTab("unknown-agent-with-tab"),
    ),
    [workspaceKey("server-a", "gone")]: layoutWith(draftTab("draft-in-gone-workspace")),
    [workspaceKey("server-b")]: layoutWith(agentTab("subagent-open-on-other-host")),
  },
  sheetsByWorkspace: {
    [workspaceKey("server-a")]: ["sheet-draft", "subagent-in-sheet"].map((id) => ({
      tab: id === "sheet-draft" ? draftTab(id) : agentTab(id),
      policy: { openAsTab: true },
      parentTabId: null,
    })),
  },
};

function isShown(scope: DictationRecordingScope): boolean {
  const shown = selectUnsentRecordings({
    unsent: [unsent("one", scope)],
    scope: HERE,
    isHomeOpen: (home) => isRecordingHomeOpen(homes, home),
  });
  return shown.length === 1;
}

describe("the recordings that a composer shows", () => {
  it("shows its own", () => {
    expect(isShown(HERE)).toBe(true);
  });

  // The first two are root agents without a tab: the user opens them from the sidebar.
  it.each(["open-agent", "cached-agent", "open-draft", "sheet-draft", "subagent-with-tab"])(
    "leaves a recording to its own open composer: %s",
    (scopeId) => {
      expect(isShown({ serverId: "server-a", scopeId })).toBe(false);
    },
  );

  it.each([
    { name: "an archived agent", serverId: "server-a", scopeId: "archived-agent" },
    {
      name: "an agent whose workspace is gone",
      serverId: "server-a",
      scopeId: "agent-in-gone-workspace",
    },
    { name: "a subagent whose tab is closed", serverId: "server-a", scopeId: "closed-subagent" },
    { name: "an archived subagent", serverId: "server-a", scopeId: "archived-subagent" },
    {
      name: "a subagent in a sheet, which has no composer",
      serverId: "server-a",
      scopeId: "subagent-in-sheet",
    },
    {
      name: "an unknown agent that still has a tab",
      serverId: "server-a",
      scopeId: "unknown-agent-with-tab",
    },
    {
      name: "a draft tab in a workspace that is gone",
      serverId: "server-a",
      scopeId: "draft-in-gone-workspace",
    },
    {
      name: "a subagent with a tab on another host only",
      serverId: "server-a",
      scopeId: "subagent-open-on-other-host",
    },
    { name: "an agent or draft that is gone", serverId: "server-a", scopeId: "unknown" },
    { name: "a removed host", serverId: "server-gone", scopeId: "open-agent" },
    { name: "the same draft id on another host", serverId: "server-gone", scopeId: "open-draft" },
    { name: "a composer without a host", serverId: "", scopeId: "" },
  ])("shows the recording of $name", ({ serverId, scopeId }) => {
    expect(isShown({ serverId, scopeId })).toBe(true);
  });
});
