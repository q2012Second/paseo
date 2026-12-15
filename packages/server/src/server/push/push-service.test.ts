import pino from "pino";
import { afterEach, describe, expect, test } from "vitest";

import { PushService } from "./push-service.js";

const RETRY_LOG_MESSAGES = new Set([
  "Push send failed; retrying",
  "Push accepted by Expo",
  "Push dropped after retries",
  "Push dropped: daemon stopping",
  "Push dropped: no active tokens left",
]);

interface LogRecord {
  level: string;
  msg: string;
  [field: string]: unknown;
}

interface LogSink {
  records: LogRecord[];
  waitForMessage(msg: string): Promise<void>;
}

const logSinks: LogSink[] = [];

function createLogSink(): { logger: pino.Logger; sink: LogSink } {
  const records: LogRecord[] = [];
  const waiters: Array<{ msg: string; resolve: () => void }> = [];
  const stream = {
    write(line: string) {
      const record = JSON.parse(line) as LogRecord;
      records.push(record);
      for (const waiter of waiters.filter((entry) => entry.msg === record.msg)) {
        waiter.resolve();
      }
    },
  };
  const sink: LogSink = {
    records,
    waitForMessage(msg) {
      if (records.some((record) => record.msg === msg)) {
        return Promise.resolve();
      }
      return new Promise((resolve) => waiters.push({ msg, resolve }));
    },
  };
  logSinks.push(sink);
  const logger = pino(
    {
      level: "info",
      base: null,
      timestamp: false,
      formatters: { level: (label) => ({ level: label }) },
    },
    stream,
  );
  return { logger, sink };
}

function messagesOf(sink: LogSink): string[] {
  return sink.records.map((record) => `${record.level} ${record.msg}`);
}

function fieldsOf(sink: LogSink, msg: string): Record<string, unknown>[] {
  return sink.records
    .filter((record) => record.msg === msg)
    .map(({ level: _level, msg: _msg, component: _component, ...fields }) => fields);
}

function recipientsOf(body: Record<string, unknown>[]): unknown[] {
  return body.map((message) => message.to);
}

type ScriptedAttempt = () => Response;

interface Clock {
  now: () => number;
  advance(ms: number): void;
}

function createClock(start = 0): Clock {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
  };
}

interface HarnessOptions {
  tokens: string[];
  attempts: ScriptedAttempt[];
  clock?: Clock;
  activeTokens?: () => string[];
  onRequest?: (requestNumber: number) => void;
  waitOverrunMs?: number;
}

function createHarness(options: HarnessOptions) {
  const clock = options.clock ?? createClock();
  const bodies: Record<string, unknown>[][] = [];
  const waits: number[] = [];
  const waitEnds: number[] = [];
  const revoked: string[] = [];
  const { logger, sink } = createLogSink();
  const sendRequest: typeof fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>[]);
    options.onRequest?.(bodies.length);
    const attemptIndex = Math.min(bodies.length, options.attempts.length) - 1;
    return options.attempts[attemptIndex]();
  };
  const service = new PushService({
    logger,
    revokeToken: (token) => revoked.push(token),
    getActiveTokens: options.activeTokens ?? (() => options.tokens),
    sendRequest,
    now: clock.now,
    wait: async (ms) => {
      waits.push(ms);
      clock.advance(ms + (options.waitOverrunMs ?? 0));
      waitEnds.push(clock.now());
    },
  });
  return { service, bodies, waits, waitEnds, revoked, sink };
}

function networkFailure(code: string, syscall = "connect"): ScriptedAttempt {
  return () => {
    throw new TypeError("fetch failed", {
      cause: Object.assign(new Error(`${syscall} ${code}`), { code, syscall }),
    });
  };
}

function statusResponse(status: number, headers?: Record<string, string>): ScriptedAttempt {
  return () => new Response("{}", { status, headers });
}

function acceptedTickets(tickets?: Record<string, unknown>[]): ScriptedAttempt {
  return () => new Response(JSON.stringify({ data: tickets ?? [{ status: "ok", id: "ticket" }] }));
}

const PAYLOAD = { title: "Agent finished", body: "Done" };
const DEVICE_1 = "ExponentPushToken[device-1]";
const DEVICE_2 = "ExponentPushToken[device-2]";

afterEach(() => {
  for (const sink of logSinks.splice(0)) {
    const retryRecords = sink.records.filter((record) => RETRY_LOG_MESSAGES.has(record.msg));
    expect(JSON.stringify(retryRecords)).not.toContain("ExponentPushToken[");
  }
});

describe("PushService", () => {
  test("requests high priority for every notification across batches", async () => {
    const requests: Record<string, unknown>[][] = [];
    const sendRequest: typeof fetch = async (_url, init) => {
      const messages = JSON.parse(String(init?.body)) as Record<string, unknown>[];
      requests.push(messages);
      return new Response(
        JSON.stringify({ data: messages.map(() => ({ status: "ok", id: "ticket" })) }),
      );
    };
    const tokens = Array.from({ length: 101 }, (_, index) => `ExponentPushToken[device-${index}]`);
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: () => undefined,
      getActiveTokens: () => tokens,
      sendRequest,
    });

    await service.sendPush(tokens, {
      title: "Agent finished",
      body: "Done",
      data: { agentId: "agent" },
    });

    expect(requests.map((batch) => batch.length)).toEqual([100, 1]);
    expect(requests.flat()).toEqual(
      tokens.map((token) => ({
        to: token,
        priority: "high",
        title: "Agent finished",
        body: "Done",
        data: { agentId: "agent" },
        sound: "default",
      })),
    );
  });

  test.each([
    {
      shape: "a fetch failure caused by an unreachable network",
      failure: networkFailure("ENETUNREACH"),
      reason: "ENETUNREACH",
    },
    {
      shape: "a fetch failure caused by a DNS lookup error",
      failure: networkFailure("ENOTFOUND", "getaddrinfo"),
      reason: "ENOTFOUND",
    },
    {
      shape: "a fetch failure caused by refused connections on every address",
      failure: () => {
        const refused = () =>
          Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
            syscall: "connect",
          });
        throw new TypeError("fetch failed", {
          cause: Object.assign(new AggregateError([refused(), refused()]), {
            code: "ECONNREFUSED",
          }),
        });
      },
      reason: "ECONNREFUSED",
    },
    {
      shape: "a connect timeout",
      failure: () => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("Connect Timeout Error"), {
            code: "UND_ERR_CONNECT_TIMEOUT",
          }),
        });
      },
      reason: "UND_ERR_CONNECT_TIMEOUT",
    },
  ])("delivers the push after $shape", async ({ failure, reason }) => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [failure, acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(2);
    expect(harness.bodies[1]).toEqual(harness.bodies[0]);
    expect(harness.waits).toEqual([2_000]);
    expect(messagesOf(harness.sink)).toEqual([
      "warn Push send failed; retrying",
      "info Push accepted by Expo",
    ]);
    expect(fieldsOf(harness.sink, "Push send failed; retrying")).toEqual([
      { attempt: 1, retryInMs: 2_000, reason, tokenCount: 1 },
    ]);
    expect(fieldsOf(harness.sink, "Push accepted by Expo")).toEqual([
      { attempts: 2, tokenCount: 1, ticketErrorCount: 0 },
    ]);
  });

  test("delivers the push after an Expo server error", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [statusResponse(503), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(2);
    expect(harness.waits).toEqual([2_000]);
    expect(fieldsOf(harness.sink, "Push send failed; retrying")).toEqual([
      { attempt: 1, retryInMs: 2_000, reason: "status 503", tokenCount: 1 },
    ]);
    expect(fieldsOf(harness.sink, "Push accepted by Expo")).toEqual([
      { attempts: 2, tokenCount: 1, ticketErrorCount: 0 },
    ]);
  });

  test("waits as long as Retry-After asks when Expo rate limits the push", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [statusResponse(429, { "Retry-After": "7" }), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(2);
    expect(harness.waits).toEqual([7_000]);
    expect(fieldsOf(harness.sink, "Push send failed; retrying")).toEqual([
      { attempt: 1, retryInMs: 7_000, reason: "status 429", tokenCount: 1 },
    ]);
  });

  test("reads a Retry-After given as an HTTP date", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      clock: createClock(Date.parse("2026-12-15T10:00:00.000Z")),
      attempts: [
        statusResponse(429, { "Retry-After": "Tue, 15 Dec 2026 10:00:09 GMT" }),
        acceptedTickets(),
      ],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.waits).toEqual([9_000]);
  });

  test("keeps the backoff wait when Retry-After is shorter or invalid", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [
        statusResponse(429, { "Retry-After": "1" }),
        statusResponse(503, { "Retry-After": "soon" }),
        statusResponse(503, { "Retry-After": "-5" }),
        acceptedTickets(),
      ],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.waits).toEqual([2_000, 4_000, 8_000]);
  });

  test("does not retry a push that Expo rejects as a bad request", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [statusResponse(400), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["error Expo push API error"]);
    expect(fieldsOf(harness.sink, "Expo push API error")).toEqual([
      { status: 400, statusText: "" },
    ]);
  });

  test("does not resend an accepted push with ticket errors and revokes unregistered devices", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1, DEVICE_2],
      attempts: [
        acceptedTickets([
          { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
          { status: "ok", id: "ticket" },
        ]),
      ],
    });

    await harness.service.sendPush([DEVICE_1, DEVICE_2], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(harness.revoked).toEqual([DEVICE_1]);
    expect(messagesOf(harness.sink)).toEqual([
      "error Push failed for token",
      "info Push accepted by Expo",
    ]);
    expect(fieldsOf(harness.sink, "Push accepted by Expo")).toEqual([
      { attempts: 1, tokenCount: 2, ticketErrorCount: 1 },
    ]);
  });

  test("does not retry an accepted push whose response body cannot be read", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [() => new Response("not json", { status: 200 }), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["error Failed to send push notifications"]);
  });

  test("does not retry when the connection resets after the request was sent", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [
        () => {
          throw new TypeError("fetch failed", {
            cause: Object.assign(new Error("read ECONNRESET"), {
              code: "ECONNRESET",
              syscall: "read",
            }),
          });
        },
        acceptedTickets(),
      ],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["error Failed to send push notifications"]);
  });

  test("does not retry when the network drops while the request is written", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [networkFailure("ENETUNREACH", "write"), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["error Failed to send push notifications"]);
  });

  test("drops the push when the retry wait ends past the retry deadline", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [networkFailure("ENETUNREACH"), acceptedTickets()],
      waitOverrunMs: 10 * 60_000,
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(messagesOf(harness.sink)).toEqual([
      "warn Push send failed; retrying",
      "error Push dropped after retries",
    ]);
    expect(fieldsOf(harness.sink, "Push dropped after retries")).toEqual([
      { attempts: 1, elapsedMs: 602_000, reason: "ENETUNREACH" },
    ]);
  });

  test("drops the push with one error line after the last retry fails", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [networkFailure("ENETUNREACH")],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(6);
    expect(harness.waits).toEqual([2_000, 4_000, 8_000, 16_000, 30_000]);
    expect(messagesOf(harness.sink)).toEqual([
      "warn Push send failed; retrying",
      "warn Push send failed; retrying",
      "warn Push send failed; retrying",
      "warn Push send failed; retrying",
      "warn Push send failed; retrying",
      "error Push dropped after retries",
    ]);
    expect(fieldsOf(harness.sink, "Push dropped after retries")).toEqual([
      { attempts: 6, elapsedMs: 60_000, reason: "ENETUNREACH" },
    ]);
  });

  test("drops the push instead of waiting past the retry deadline", async () => {
    const clock = createClock();
    const harness = createHarness({
      tokens: [DEVICE_1],
      clock,
      attempts: [networkFailure("ENETUNREACH")],
      onRequest: () => clock.advance(20_000),
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(4);
    expect(harness.waits).toEqual([2_000, 4_000, 8_000]);
    expect(harness.waitEnds).toEqual([22_000, 46_000, 74_000]);
    expect(fieldsOf(harness.sink, "Push dropped after retries")).toEqual([
      { attempts: 4, elapsedMs: 94_000, reason: "ENETUNREACH" },
    ]);
  });

  test("drops the push at once when Retry-After ends past the retry deadline", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [statusResponse(429, { "Retry-After": "600" }), acceptedTickets()],
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["error Push dropped after retries"]);
    expect(fieldsOf(harness.sink, "Push dropped after retries")).toEqual([
      { attempts: 1, elapsedMs: 0, reason: "status 429" },
    ]);
  });

  test("does not resend to a device revoked during the retry wait", async () => {
    let activeTokens = [DEVICE_1, DEVICE_2];
    const harness = createHarness({
      tokens: [DEVICE_1, DEVICE_2],
      activeTokens: () => activeTokens,
      attempts: [networkFailure("ENETUNREACH"), acceptedTickets()],
      onRequest: () => {
        activeTokens = [DEVICE_2];
      },
    });

    await harness.service.sendPush([DEVICE_1, DEVICE_2], PAYLOAD);

    expect(harness.bodies.map(recipientsOf)).toEqual([[DEVICE_1, DEVICE_2], [DEVICE_2]]);
    expect(fieldsOf(harness.sink, "Push accepted by Expo")).toEqual([
      { attempts: 2, tokenCount: 1, ticketErrorCount: 0 },
    ]);
  });

  test("stops retrying when every device was revoked during the retry wait", async () => {
    let activeTokens = [DEVICE_1];
    const harness = createHarness({
      tokens: [DEVICE_1],
      activeTokens: () => activeTokens,
      attempts: [networkFailure("ENETUNREACH"), acceptedTickets()],
      onRequest: () => {
        activeTokens = [];
      },
    });

    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(messagesOf(harness.sink)).toEqual([
      "warn Push send failed; retrying",
      "info Push dropped: no active tokens left",
    ]);
    expect(fieldsOf(harness.sink, "Push dropped: no active tokens left")).toEqual([
      { attempts: 1 },
    ]);
  });

  test("stops a pending retry wait when the service closes", async () => {
    const { logger, sink } = createLogSink();
    let requestCount = 0;
    let markWaitStarted = () => {};
    const waitStarted = new Promise<void>((resolve) => {
      markWaitStarted = resolve;
    });
    const service = new PushService({
      logger,
      revokeToken: () => undefined,
      getActiveTokens: () => [DEVICE_1],
      sendRequest: async () => {
        requestCount += 1;
        return networkFailure("ENETUNREACH")();
      },
      now: () => 0,
      wait: (_ms, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
          markWaitStarted();
        }),
    });

    const sending = service.sendPush([DEVICE_1], PAYLOAD);
    await waitStarted;
    service.close();
    await sending;

    expect(requestCount).toEqual(1);
    expect(messagesOf(sink)).toEqual([
      "warn Push send failed; retrying",
      "warn Push dropped: daemon stopping",
    ]);
    expect(fieldsOf(sink, "Push dropped: daemon stopping")).toEqual([{ attempts: 1 }]);
  });

  test("clears the default retry timer when the service closes", async () => {
    const { logger, sink } = createLogSink();
    let requestCount = 0;
    const service = new PushService({
      logger,
      revokeToken: () => undefined,
      getActiveTokens: () => [DEVICE_1],
      sendRequest: async () => {
        requestCount += 1;
        return statusResponse(429, { "Retry-After": "60" })();
      },
    });

    const sending = service.sendPush([DEVICE_1], PAYLOAD);
    await sink.waitForMessage("Push send failed; retrying");
    service.close();
    await sending;

    expect(requestCount).toEqual(1);
    expect(messagesOf(sink)).toEqual([
      "warn Push send failed; retrying",
      "warn Push dropped: daemon stopping",
    ]);
  });

  test("starts no retry after the service closed", async () => {
    const harness = createHarness({
      tokens: [DEVICE_1],
      attempts: [networkFailure("ENETUNREACH"), acceptedTickets()],
    });

    harness.service.close();
    await harness.service.sendPush([DEVICE_1], PAYLOAD);

    expect(harness.bodies).toHaveLength(1);
    expect(harness.waits).toEqual([]);
    expect(messagesOf(harness.sink)).toEqual(["warn Push dropped: daemon stopping"]);
  });
});
