import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { PluginClientSnapshot } from "@getpaseo/plugin/client/host";
import type { InstalledPlugin } from "../types";

export type WorkspaceRowFilterPlugin = Pick<
  InstalledPlugin,
  "id" | "serverId" | "workspaceRowFilters"
>;

const EMPTY_AGENTS: readonly PluginAgentSnapshot[] = [];
const warnedFilters = new WeakSet<object>();

function agentsKey(hostId: string, workspaceId: string): string {
  return `${hostId}:${workspaceId}`;
}

export function hasWorkspaceRowFilters(plugins: readonly WorkspaceRowFilterPlugin[]): boolean {
  return plugins.some((plugin) => plugin.workspaceRowFilters.length > 0);
}

/**
 * Keys (`<hostId>:<workspaceId>`) of the workspaces that a plugin's filter hides. A filter only
 * sees workspaces of its own plugin's host.
 */
export function hiddenWorkspaceKeys(
  plugins: readonly WorkspaceRowFilterPlugin[],
  snapshot: Pick<PluginClientSnapshot, "workspaces" | "agents">,
): Set<string> {
  const hidden = new Set<string>();
  if (!hasWorkspaceRowFilters(plugins)) return hidden;
  const agentsByWorkspace = new Map<string, PluginAgentSnapshot[]>();
  for (const agent of snapshot.agents) {
    const key = agentsKey(agent.hostId, agent.workspaceId);
    const agents = agentsByWorkspace.get(key);
    if (agents) agents.push(agent);
    else agentsByWorkspace.set(key, [agent]);
  }
  for (const workspace of snapshot.workspaces) {
    const key = agentsKey(workspace.hostId, workspace.id);
    const agents = agentsByWorkspace.get(key) ?? EMPTY_AGENTS;
    const isHidden = plugins.some(
      (plugin) =>
        plugin.serverId === workspace.hostId &&
        plugin.workspaceRowFilters.some((filter) => {
          try {
            return filter.hide({ workspace, agents }) === true;
          } catch (error) {
            if (!warnedFilters.has(filter)) {
              warnedFilters.add(filter);
              console.warn(
                `[Plugins] Workspace row filter ${filter.id} of ${plugin.id} threw; its rows stay visible`,
                error,
              );
            }
            return false;
          }
        }),
    );
    if (isHidden) hidden.add(key);
  }
  return hidden;
}
