import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { PluginAgentTabCloseRuleInput } from "@getpaseo/plugin/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAgentKeptOnTabClose, type AgentTabCloseRulePlugin } from "./model";

function agent(hostId: string, id: string): PluginAgentSnapshot {
  return { hostId, id } as unknown as PluginAgentSnapshot;
}

function plugin(
  id: string,
  serverId: string,
  keepAgent: (input: PluginAgentTabCloseRuleInput) => boolean,
): AgentTabCloseRulePlugin {
  return { id, serverId, agentTabCloseRules: [{ id: `${id}-rule`, keepAgent }] };
}

function throwingPlugin(id: string): AgentTabCloseRulePlugin {
  return plugin(id, "host-a", () => {
    throw new Error("boom");
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isAgentKeptOnTabClose", () => {
  it("keeps an agent when any installed rule keeps it", () => {
    const plugins = [
      plugin("one", "host-a", ({ agent: { id } }) => id === "coordinator"),
      plugin("two", "host-a", ({ agent: { id } }) => id === "reviewer"),
    ];

    expect(isAgentKeptOnTabClose(plugins, agent("host-a", "coordinator"))).toBe(true);
    expect(isAgentKeptOnTabClose(plugins, agent("host-a", "reviewer"))).toBe(true);
    expect(isAgentKeptOnTabClose(plugins, agent("host-a", "helper"))).toBe(false);
  });

  it("keeps nothing when no rule is installed", () => {
    expect(isAgentKeptOnTabClose([], agent("host-a", "coordinator"))).toBe(false);
    expect(
      isAgentKeptOnTabClose(
        [{ id: "plain", serverId: "host-a", agentTabCloseRules: [] }],
        agent("host-a", "coordinator"),
      ),
    ).toBe(false);
  });

  it("asks a rule only about agents of its own plugin's host", () => {
    const keepAgent = vi.fn(() => true);

    expect(
      isAgentKeptOnTabClose([plugin("one", "host-b", keepAgent)], agent("host-a", "coordinator")),
    ).toBe(false);
    expect(keepAgent).not.toHaveBeenCalled();
  });

  it("does not keep an agent for a truthy answer that is not true", () => {
    const answersPromise = plugin("async", "host-a", (() => Promise.resolve(true)) as never);

    expect(isAgentKeptOnTabClose([answersPromise], agent("host-a", "coordinator"))).toBe(false);
  });

  it("warns once per rule that throws and still asks the later rules", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = [throwingPlugin("broken"), throwingPlugin("also-broken")];

    expect(isAgentKeptOnTabClose(broken, agent("host-a", "coordinator"))).toBe(false);
    expect(isAgentKeptOnTabClose(broken, agent("host-a", "coordinator"))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);

    expect(
      isAgentKeptOnTabClose(
        [...broken, plugin("works", "host-a", () => true)],
        agent("host-a", "coordinator"),
      ),
    ).toBe(true);
  });
});
