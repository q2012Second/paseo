import { describe, expect, test } from "vitest";
import {
  FileSubscribeRequestSchema,
  FileSubscribeResponseSchema,
  FileUnsubscribeRequestSchema,
  FileUpdateSchema,
  FileWriteRequestSchema,
  FileWriteResponseSchema,
  ServerInfoStatusPayloadSchema,
  SessionInboundMessageSchema,
  SessionOutboundMessageSchema,
} from "./messages.js";

describe("workspace file editing messages", () => {
  test("keeps the capability optional for older server info payloads", () => {
    expect(
      ServerInfoStatusPayloadSchema.parse({
        status: "server_info",
        serverId: "server-1",
        features: {},
      }).features?.workspaceFileEditing,
    ).toBeUndefined();
  });

  test("carries the write limit, and parses a server info without it", () => {
    const parse = (features: Record<string, unknown>) =>
      ServerInfoStatusPayloadSchema.parse({
        status: "server_info",
        serverId: "server-1",
        features,
      }).features;

    expect(parse({ maxEditableFileBytes: 8_388_608 })?.maxEditableFileBytes).toBe(8_388_608);
    expect(parse({ fileByteWrites: true })).toEqual({ fileByteWrites: true });
  });

  test("parses subscribe, unsubscribe, and version update messages", () => {
    expect(
      FileSubscribeRequestSchema.parse({
        type: "fs.file.subscribe.request",
        cwd: "/workspace",
        path: "file.ts",
        subscriptionId: "subscription-1",
        requestId: "request-1",
      }).subscriptionId,
    ).toBe("subscription-1");
    expect(
      FileSubscribeResponseSchema.parse({
        type: "fs.file.subscribe.response",
        payload: {
          subscriptionId: "subscription-1",
          initial: {
            status: "ready",
            cwd: "/workspace",
            path: "file.ts",
            size: 12,
            modifiedAt: "2026-07-18T00:00:00.000Z",
          },
          requestId: "request-1",
        },
      }).payload.initial.status,
    ).toBe("ready");
    expect(
      FileUnsubscribeRequestSchema.parse({
        type: "fs.file.unsubscribe.request",
        subscriptionId: "subscription-1",
        requestId: "request-2",
      }).subscriptionId,
    ).toBe("subscription-1");
    expect(
      FileUpdateSchema.parse({
        type: "fs.file.update",
        payload: {
          subscriptionId: "subscription-1",
          version: { status: "missing", cwd: "/workspace", path: "file.ts" },
        },
      }).payload.version.status,
    ).toBe("missing");
  });

  test("parses optimistic write requests and conflict responses", () => {
    expect(
      FileWriteRequestSchema.parse({
        type: "fs.file.write.request",
        cwd: "/workspace",
        path: "file.ts",
        content: "const value = 1;\n",
        expectedModifiedAt: "2026-07-18T00:00:00.000Z",
        requestId: "request-1",
      }).content,
    ).toBe("const value = 1;\n");
    expect(
      FileWriteResponseSchema.parse({
        type: "fs.file.write.response",
        payload: {
          result: {
            status: "conflict",
            version: {
              status: "ready",
              cwd: "/workspace",
              path: "file.ts",
              size: 20,
              modifiedAt: "2026-07-18T00:00:01.000Z",
            },
          },
          requestId: "request-1",
        },
      }).payload.result.status,
    ).toBe("conflict");
  });
});

describe("file name lookup messages", () => {
  const request = {
    type: "fs.file.find_by_names.request",
    cwd: "/workspace",
    names: ["Q3 budget.xlsx", "src/main.ts"],
    requestId: "request-1",
  };

  test("parses a lookup and its answer", () => {
    expect(SessionInboundMessageSchema.parse(request)).toEqual(request);
    const response = {
      type: "fs.file.find_by_names.response",
      payload: {
        files: [{ name: "Q3 budget.xlsx", path: "reports/Q3 budget.xlsx" }],
        error: null,
        requestId: "request-1",
      },
    };
    expect(SessionOutboundMessageSchema.parse(response)).toEqual(response);
  });

  test("bounds the names of one lookup", () => {
    const accepts = (names: string[]) =>
      SessionInboundMessageSchema.safeParse({ ...request, names }).success;
    expect(accepts(Array.from({ length: 200 }, (_, index) => `${index}.md`))).toBe(true);
    expect(accepts(["a".repeat(1_024)])).toBe(true);
    expect(accepts([])).toBe(false);
    expect(accepts(Array.from({ length: 201 }, (_, index) => `${index}.md`))).toBe(false);
    expect(accepts(["a".repeat(1_025)])).toBe(false);
  });

  test("reads the capability, and keeps server info from older and newer hosts valid", () => {
    const parseFeatures = (features: Record<string, boolean>) =>
      ServerInfoStatusPayloadSchema.parse({
        status: "server_info",
        serverId: "server-1",
        features,
      }).features;
    expect(parseFeatures({ fileNameLookup: true })).toEqual({ fileNameLookup: true });
    expect(parseFeatures({})).toEqual({});
    expect(parseFeatures({ capabilityOfNewerHost: true })).toEqual({});
  });
});
