import { describe, expect, it } from "vitest";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { WorkspaceAgentActivity } from "@/utils/workspace-agent-activity";
import type { WorkspaceChats } from "@/utils/workspace-chats";
import {
  areSidebarWorkspaceSessionsEqual,
  selectSidebarWorkspaceSessions,
  type SidebarWorkspaceSession,
} from "./sidebar-workspaces-view-model";

function workspaceMap(): Map<string, WorkspaceDescriptor> {
  return new Map();
}

function activityMap(): Map<string, WorkspaceAgentActivity> {
  return new Map();
}

function chatsMap(): Map<string, WorkspaceChats> {
  return new Map();
}

function sidebarSession(input?: Partial<Omit<SidebarWorkspaceSession, "serverId">>) {
  return {
    workspaces: input?.workspaces ?? workspaceMap(),
    workspaceAgentActivity: input?.workspaceAgentActivity ?? activityMap(),
    workspaceChats: input?.workspaceChats ?? chatsMap(),
  };
}

describe("sidebar workspace session selection", () => {
  it("selects only sessions needed by sidebar placements", () => {
    const hostA = sidebarSession();
    const hostB = sidebarSession();
    const unusedHost = sidebarSession();

    expect(
      selectSidebarWorkspaceSessions(
        {
          "host-a": hostA,
          "host-b": hostB,
          unused: unusedHost,
        },
        ["host-b", "missing", "host-a"],
      ),
    ).toEqual([
      {
        serverId: "host-b",
        workspaces: hostB.workspaces,
        workspaceAgentActivity: hostB.workspaceAgentActivity,
        workspaceChats: hostB.workspaceChats,
      },
      {
        serverId: "host-a",
        workspaces: hostA.workspaces,
        workspaceAgentActivity: hostA.workspaceAgentActivity,
        workspaceChats: hostA.workspaceChats,
      },
    ]);
  });

  it("ignores high-frequency session changes outside the sidebar indexes", () => {
    const workspaces = workspaceMap();
    const workspaceChats = chatsMap();
    const workspaceAgentActivity = activityMap();

    const previous = selectSidebarWorkspaceSessions(
      { "host-a": sidebarSession({ workspaces, workspaceAgentActivity, workspaceChats }) },
      ["host-a"],
    );
    const next = selectSidebarWorkspaceSessions(
      { "host-a": sidebarSession({ workspaces, workspaceAgentActivity, workspaceChats }) },
      ["host-a"],
    );

    expect(previous).not.toBe(next);
    expect(areSidebarWorkspaceSessionsEqual(previous, next)).toBe(true);
  });

  it.each([
    { index: "workspaces", change: { workspaces: workspaceMap() } },
    { index: "workspaceAgentActivity", change: { workspaceAgentActivity: activityMap() } },
    { index: "workspaceChats", change: { workspaceChats: chatsMap() } },
  ])("detects a change of $index alone", ({ change }) => {
    const session = sidebarSession();
    const previous = selectSidebarWorkspaceSessions({ "host-a": session }, ["host-a"]);
    const next = selectSidebarWorkspaceSessions({ "host-a": { ...session, ...change } }, [
      "host-a",
    ]);

    expect(areSidebarWorkspaceSessionsEqual(previous, next)).toBe(false);
  });
});
