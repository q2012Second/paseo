import { describe, expect, test } from "vitest";

import {
  CreateTerminalRequestSchema,
  ServerInfoStatusPayloadSchema,
  SessionOutboundMessageSchema,
  WSHelloMessageSchema,
} from "./messages.js";

const CREATE = { type: "create_terminal_request" as const, cwd: "/work/repo", requestId: "req-1" };
const TERMINAL = { id: "term-1", name: "zsh", cwd: "/work/repo", workspaceId: "ws-1" };

describe("background terminals protocol", () => {
  test("parses a create request with and without background", () => {
    expect(CreateTerminalRequestSchema.parse(CREATE)).toEqual(CREATE);
    expect(CreateTerminalRequestSchema.parse({ ...CREATE, background: true }).background).toBe(
      true,
    );
  });

  test("parses terminal lists, changes and create responses with and without background", () => {
    const terminals = [TERMINAL, { ...TERMINAL, id: "term-2", background: true }];
    expect(
      SessionOutboundMessageSchema.parse({
        type: "list_terminals_response",
        payload: { terminals, requestId: "req-list" },
      }),
    ).toMatchObject({ payload: { terminals } });
    expect(
      SessionOutboundMessageSchema.parse({
        type: "terminals_changed",
        payload: { cwd: "/work/repo", terminals },
      }),
    ).toMatchObject({ payload: { terminals } });
    expect(
      SessionOutboundMessageSchema.parse({
        type: "create_terminal_response",
        payload: { terminal: terminals[1], error: null, requestId: "req-1" },
      }),
    ).toMatchObject({ payload: { terminal: { background: true } } });
  });

  test("parses server info and hello with and without the background terminals flags", () => {
    const serverInfo = { status: "server_info", serverId: "srv-1" };
    expect(ServerInfoStatusPayloadSchema.parse(serverInfo).features).toBeUndefined();
    expect(
      ServerInfoStatusPayloadSchema.parse({
        ...serverInfo,
        features: { backgroundTerminals: true },
      }).features?.backgroundTerminals,
    ).toBe(true);

    const hello = { type: "hello", clientId: "clsk_test", clientType: "cli", protocolVersion: 1 };
    expect(WSHelloMessageSchema.parse(hello).capabilities).toBeUndefined();
    expect(
      WSHelloMessageSchema.parse({ ...hello, capabilities: { background_terminals: true } })
        .capabilities?.background_terminals,
    ).toBe(true);
  });
});
