import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { InstalledPlugin } from "../types";

export type AgentTabCloseRulePlugin = Pick<
  InstalledPlugin,
  "id" | "serverId" | "agentTabCloseRules"
>;

const warnedRules = new WeakSet<object>();

/**
 * Whether a plugin's rule keeps this agent when its tab closes. A rule only sees agents of its own
 * plugin's host.
 */
export function isAgentKeptOnTabClose(
  plugins: readonly AgentTabCloseRulePlugin[],
  agent: PluginAgentSnapshot,
): boolean {
  return plugins.some(
    (plugin) =>
      plugin.serverId === agent.hostId &&
      plugin.agentTabCloseRules.some((rule) => {
        try {
          return rule.keepAgent({ agent }) === true;
        } catch (error) {
          if (!warnedRules.has(rule)) {
            warnedRules.add(rule);
            console.warn(
              `[Plugins] Agent tab close rule ${rule.id} of ${plugin.id} threw; closing the tab archives the agent`,
              error,
            );
          }
          return false;
        }
      }),
  );
}
