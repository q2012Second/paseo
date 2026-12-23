import type { SheetTab } from "@/stores/workspace-layout-store";
import { collectAllTabs, type WorkspaceLayout } from "@/stores/workspace-layout-actions";
import { parseWorkspaceTabPersistenceKey, type WorkspaceTab } from "@/workspace-tabs/model";
import type { UnsentRecording } from "./recordings";
import type { DictationRecordingScope } from "./types";

export interface HomeAgent {
  archivedAt?: Date | null;
  parentAgentId?: string | null;
  workspaceId?: string;
}

interface HomeSession {
  agents: ReadonlyMap<string, HomeAgent>;
  agentDetails: ReadonlyMap<string, HomeAgent>;
  workspaces: ReadonlyMap<string, unknown>;
}

export interface RecordingHomes {
  sessions: Readonly<Record<string, HomeSession | undefined>>;
  layoutByWorkspace: Readonly<Record<string, WorkspaceLayout>>;
  sheetsByWorkspace: Readonly<Record<string, readonly SheetTab[]>>;
}

export interface SelectUnsentRecordingsInput {
  unsent: readonly UnsentRecording[];
  /** The composer that shows the recordings. */
  scope: DictationRecordingScope;
  isHomeOpen: (scope: DictationRecordingScope) => boolean;
}

function isSameScope(left: DictationRecordingScope, right: DictationRecordingScope): boolean {
  return left.serverId === right.serverId && left.scopeId === right.scopeId;
}

/** A recording that its own chat cannot show is shown everywhere, so that it is never out of reach. */
export function selectUnsentRecordings(input: SelectUnsentRecordingsInput): UnsentRecording[] {
  const { unsent, scope, isHomeOpen } = input;
  return unsent.filter((recording) => isSameScope(recording, scope) || !isHomeOpen(recording));
}

/** True only when the user can surely reach the composer that made the recording. */
export function isRecordingHomeOpen(
  homes: RecordingHomes,
  { serverId, scopeId }: DictationRecordingScope,
): boolean {
  const session = homes.sessions[serverId];
  if (!session) return false;
  const agent = session.agents.get(scopeId) ?? session.agentDetails.get(scopeId);
  if (agent?.archivedAt) return false;
  const { workspaces } = session;
  // Only a root agent stays in the sidebar when its tab is closed. Archiving a workspace does not
  // always archive its agents.
  if (agent && !agent.parentAgentId) return !agent.workspaceId || workspaces.has(agent.workspaceId);

  // Tabs stay in the store after another client archives their agent or workspace.
  function isKnownWorkspace(workspaceKey: string): boolean {
    const workspace = parseWorkspaceTabPersistenceKey(workspaceKey);
    return workspace?.serverId === serverId && workspaces.has(workspace.workspaceId);
  }

  function isHomeDraft({ tabId, target }: WorkspaceTab): boolean {
    return target.kind === "draft" && tabId === scopeId;
  }

  function isHomeTab(tab: WorkspaceTab): boolean {
    if (tab.target.kind === "agent") return agent !== undefined && tab.target.agentId === scopeId;
    return isHomeDraft(tab);
  }

  return (
    Object.entries(homes.layoutByWorkspace).some(
      ([workspaceKey, layout]) =>
        isKnownWorkspace(workspaceKey) && collectAllTabs(layout.root).some(isHomeTab),
    ) ||
    // An agent in a sheet has no composer.
    Object.entries(homes.sheetsByWorkspace).some(
      ([workspaceKey, sheets]) =>
        isKnownWorkspace(workspaceKey) && sheets.some(({ tab }) => isHomeDraft(tab)),
    )
  );
}
