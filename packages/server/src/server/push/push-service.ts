import { setTimeout as sleep } from "node:timers/promises";
import type pino from "pino";

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default";
  priority?: "default" | "normal" | "high";
}

interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

type AttemptOutcome =
  | { status: "accepted"; ticketErrorCount: number }
  | { status: "failed" }
  | { status: "retryable"; reason: string; retryAfterMs: number };

interface PushServiceOptions {
  logger: pino.Logger;
  revokeToken: (token: string) => void;
  sendRequest?: typeof fetch;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const MAX_BATCH_SIZE = 100;

// A Wi-Fi change or wake from sleep restores the route in ~2-30 s, growing waits follow Expo's
// 429/5xx backoff advice, and an alert more than ~1.5 min late is mostly stale.
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];
const RETRY_DEADLINE_MS = 90_000;

// The request never left this machine, so Expo cannot have it and a resend cannot double the push.
const PRE_SEND_ERROR_CODES = new Set([
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTUNREACH",
  "EHOSTDOWN",
  "ECONNREFUSED",
  "EADDRNOTAVAIL",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

// The same codes on a read or write can come after Expo got the request.
const PRE_SEND_SYSCALLS: ReadonlySet<unknown> = new Set(["connect", "getaddrinfo"]);

function waitUnref(ms: number, signal: AbortSignal): Promise<void> {
  return sleep(ms, undefined, { signal, ref: false });
}

function preSendErrorCodeOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const code = "code" in value ? value.code : undefined;
  if (typeof code !== "string") {
    return null;
  }
  if (!PRE_SEND_ERROR_CODES.has(code)) {
    return null;
  }
  const syscall = "syscall" in value ? value.syscall : undefined;
  const raisedBeforeSend = syscall === undefined || PRE_SEND_SYSCALLS.has(syscall);
  return raisedBeforeSend ? code : null;
}

function findPreSendErrorCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const aggregated: unknown[] = cause instanceof AggregateError ? cause.errors : [];
  const codes = [error, cause, ...aggregated].map(preSendErrorCodeOf);
  return codes.find((code) => code !== null) ?? null;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function parseRetryAfterMs(header: string | null, now: number): number {
  if (header === null) {
    return 0;
  }
  const value = header.trim();
  if (/^-?\d+$/.test(value)) {
    return Math.max(0, Number(value) * 1000);
  }
  const date = Date.parse(value);
  if (Number.isNaN(date)) {
    return 0;
  }
  return Math.max(0, date - now);
}

function retryDelayMs(options: {
  attempt: number;
  elapsedMs: number;
  retryAfterMs: number;
}): number | null {
  if (options.attempt > RETRY_DELAYS_MS.length) {
    return null;
  }
  const delayMs = Math.max(RETRY_DELAYS_MS[options.attempt - 1], options.retryAfterMs);
  const endsPastDeadline = options.elapsedMs + delayMs > RETRY_DEADLINE_MS;
  return endsPastDeadline ? null : delayMs;
}

/**
 * Service for sending Expo push notifications.
 * Handles batching, retries after network failures, and invalid token removal.
 */
export class PushService {
  private readonly logger: pino.Logger;
  private readonly revokeToken: (token: string) => void;
  private readonly sendRequest: typeof fetch;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly now: () => number;
  private readonly stopController = new AbortController();

  constructor(options: PushServiceOptions) {
    this.logger = options.logger.child({ component: "push-service" });
    this.revokeToken = options.revokeToken;
    this.sendRequest = options.sendRequest ?? fetch;
    this.wait = options.wait ?? waitUnref;
    this.now = options.now ?? Date.now;
  }

  close(): void {
    this.stopController.abort();
  }

  /** `getCurrentTokens` is read before each retry: a login can end while a batch waits. */
  async sendPush(
    tokens: string[],
    payload: PushPayload,
    getCurrentTokens: () => string[],
  ): Promise<void> {
    if (tokens.length === 0) {
      return;
    }

    // Expo defaults to "normal" priority on Android, which FCM holds back while
    // the device dozes, so notifications arrive minutes late. iOS already
    // defaults to "high".
    const messages: ExpoPushMessage[] = tokens.map((token) => ({
      to: token,
      title: payload.title,
      body: payload.body,
      data: payload.data,
      sound: "default",
      priority: "high",
    }));

    // Batch tokens (max 100 per request per Expo limits)
    const batches: ExpoPushMessage[][] = [];
    for (let i = 0; i < messages.length; i += MAX_BATCH_SIZE) {
      batches.push(messages.slice(i, i + MAX_BATCH_SIZE));
    }

    await Promise.all(batches.map((batch) => this.sendBatch(batch, getCurrentTokens)));
  }

  private async sendBatch(
    initialMessages: ExpoPushMessage[],
    getCurrentTokens: () => string[],
  ): Promise<void> {
    const startedAt = this.now();
    let messages = initialMessages;

    for (let attempt = 1; ; attempt++) {
      const outcome = await this.attemptSend(messages);
      if (outcome.status === "accepted") {
        this.logger.info(
          {
            attempts: attempt,
            tokenCount: messages.length,
            ticketErrorCount: outcome.ticketErrorCount,
          },
          "Push accepted by Expo",
        );
        return;
      }
      if (outcome.status === "failed") {
        return;
      }
      if (this.stopController.signal.aborted) {
        this.logger.warn({ attempts: attempt }, "Push dropped: daemon stopping");
        return;
      }

      const elapsedMs = this.now() - startedAt;
      const retryInMs = retryDelayMs({ attempt, elapsedMs, retryAfterMs: outcome.retryAfterMs });
      if (retryInMs === null) {
        this.logger.error(
          { attempts: attempt, elapsedMs, reason: outcome.reason },
          "Push dropped after retries",
        );
        return;
      }

      this.logger.warn(
        { attempt, retryInMs, reason: outcome.reason, tokenCount: messages.length },
        "Push send failed; retrying",
      );
      if ((await this.waitBeforeRetry(retryInMs)) === "stopped") {
        this.logger.warn({ attempts: attempt }, "Push dropped: daemon stopping");
        return;
      }
      // Timers stop while the machine sleeps but the wall clock does not,
      // so a wait can end hours late.
      const elapsedAfterWaitMs = this.now() - startedAt;
      if (elapsedAfterWaitMs > RETRY_DEADLINE_MS) {
        this.logger.error(
          { attempts: attempt, elapsedMs: elapsedAfterWaitMs, reason: outcome.reason },
          "Push dropped after retries",
        );
        return;
      }

      const currentTokens = new Set(getCurrentTokens());
      messages = messages.filter((message) => currentTokens.has(message.to));
      if (messages.length === 0) {
        this.logger.info({ attempts: attempt }, "Push dropped: no active tokens left");
        return;
      }
    }
  }

  private async waitBeforeRetry(ms: number): Promise<"elapsed" | "stopped"> {
    const signal = this.stopController.signal;
    try {
      await this.wait(ms, signal);
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    }
    return signal.aborted ? "stopped" : "elapsed";
  }

  private async attemptSend(messages: ExpoPushMessage[]): Promise<AttemptOutcome> {
    let response: Response;
    try {
      response = await this.sendRequest(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(messages),
      });
    } catch (error) {
      const preSendErrorCode = findPreSendErrorCode(error);
      if (preSendErrorCode !== null) {
        return { status: "retryable", reason: preSendErrorCode, retryAfterMs: 0 };
      }
      this.logger.error({ err: error }, "Failed to send push notifications");
      return { status: "failed" };
    }

    if (isRetryableStatus(response.status)) {
      // Frees the connection for the retry; a body that already failed must not stop it.
      await response.body?.cancel().catch(() => undefined);
      const retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"), this.now());
      return { status: "retryable", reason: `status ${response.status}`, retryAfterMs };
    }

    if (!response.ok) {
      this.logger.error(
        { status: response.status, statusText: response.statusText },
        "Expo push API error",
      );
      return { status: "failed" };
    }

    try {
      const result = (await response.json()) as { data: ExpoPushTicket[] };
      return { status: "accepted", ticketErrorCount: this.handleTickets(messages, result.data) };
    } catch (error) {
      this.logger.error({ err: error }, "Failed to send push notifications");
      return { status: "failed" };
    }
  }

  private handleTickets(messages: ExpoPushMessage[], tickets: ExpoPushTicket[]): number {
    let ticketErrorCount = 0;
    for (let i = 0; i < tickets.length; i++) {
      const ticket = tickets[i];
      const message = messages[i];

      if (ticket.status === "error") {
        ticketErrorCount += 1;
        this.logger.error(
          { token: message.to, message: ticket.message, details: ticket.details },
          "Push failed for token",
        );

        // Remove invalid tokens
        if (
          ticket.details?.error === "DeviceNotRegistered" ||
          ticket.details?.error === "InvalidCredentials"
        ) {
          this.revokeToken(message.to);
        }
      }
    }
    return ticketErrorCount;
  }
}
