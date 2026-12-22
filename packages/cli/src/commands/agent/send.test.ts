import { Command } from "commander";
import { DaemonRpcError } from "@getpaseo/client";
import { describe, expect, it } from "vitest";
import { buildNoWaitResult, runSendCommand, sendToAgent, type AgentSendClient } from "./send.js";

const agentId = "11111111-1111-4111-8111-111111111111";

describe("runSendCommand prompt sources", () => {
  const daemonTarget = { kind: "endpoint" as const, host: "example.test:12345" };

  it.each([
    { prompt: "hello", options: { prompt: "again" } },
    { prompt: "hello", options: { promptFile: "prompt.txt" } },
    { prompt: undefined, options: { prompt: "hello", promptFile: "prompt.txt" } },
  ])("rejects more than one: $prompt $options", async ({ prompt, options }) => {
    await expect(
      runSendCommand(agentId, prompt, { ...options, daemonTarget }, new Command()),
    ).rejects.toMatchObject({ code: "CONFLICTING_PROMPT_INPUT" });
  });
});

describe("buildNoWaitResult", () => {
  it("reports the behavior the host applied to an agent's message", () => {
    expect(
      buildNoWaitResult(agentId, {
        deliveryStatus: "queued",
        activeTurnBehavior: "steer",
        guidance: "The agent is idle, so your message starts a turn now.",
      }),
    ).toEqual({
      agentId,
      status: "queued",
      activeTurnBehavior: "steer",
      message: "The agent is idle, so your message starts a turn now.",
    });
  });

  it("reports dispatched disposition and post-attempt guidance when not queued", () => {
    expect(
      buildNoWaitResult(agentId, {
        disposition: "steered",
        activeTurnBehavior: "steer",
        guidance:
          "Steered the running turn. The agent reads your message at its next step and keeps working.",
      }),
    ).toEqual({
      agentId,
      status: "sent",
      disposition: "steered",
      activeTurnBehavior: "steer",
      message:
        "Steered the running turn. The agent reads your message at its next step and keeps working.",
    });
  });

  it("leaves the behavior out when the host does not report one", () => {
    expect(buildNoWaitResult(agentId, {})).toEqual({
      agentId,
      status: "sent",
      message: "Message sent, not waiting for completion",
    });
  });
});

describe("sendToAgent with --behavior refuse", () => {
  it("reports a busy agent as AGENT_BUSY and does not wait for its turn", async () => {
    const behaviors: unknown[] = [];
    let waits = 0;
    let closes = 0;
    const client: AgentSendClient = {
      async sendAgentMessage(_agentId, _text, options) {
        behaviors.push(options?.activeTurnBehavior);
        throw new DaemonRpcError({
          requestId: "request-1",
          error: "The agent is busy. The message was not sent.",
          code: "agent_busy",
        });
      },
      async waitForFinish() {
        waits += 1;
        return { status: "idle", final: null, error: null, lastMessage: null };
      },
      async close() {
        closes += 1;
      },
    };

    await expect(
      sendToAgent(
        agentId,
        "Only when idle",
        { behavior: "refuse", daemonTarget: { kind: "endpoint", host: "example.test:12345" } },
        async () => client,
      ),
    ).rejects.toEqual({
      code: "AGENT_BUSY",
      message: "The agent is busy. The message was not sent.",
    });
    expect(behaviors).toEqual(["refuse"]);
    expect(waits).toBe(0);
    expect(closes).toBe(1);
  });
});
