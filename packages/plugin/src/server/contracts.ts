import type { PaseoApi } from "@getpaseo/client";
import type { ZodType, input as ZodInput, output as ZodOutput } from "zod";
import type { PluginRpcContract, PluginSubscriptionContract, PluginWireInput } from "../rpc.js";
import type { PluginCleanup } from "../contracts.js";
import type { ProviderRegistration } from "./provider.js";
import type { UsageSourceRegistration } from "./usage.js";
import type { PluginLifecycleRegistration } from "./lifecycle.js";
import type { PluginNotifications } from "./notifications.js";
import type { TunnelProviderRegistration } from "./tunnel.js";
import type { WorktreeManagerRegistration } from "./worktree.js";

/** Facts the daemon read from the connection that sent a plugin request. A client cannot set them. */
export type PluginCaller =
  | {
      transport: "direct";
      /** `loopback`: 127.0.0.0/8 or ::1. `local_ipc`: the daemon's unix socket or named pipe. */
      peer: "loopback" | "local_ipc" | "external";
      /** The request's Host header (`name` or `name:port`). The client sends it. */
      host: string | null;
      /**
       * The upgrade request has an `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto` or
       * `Forwarded` header: a proxy forwarded it, or the client wrote the header itself.
       */
      forwarded: boolean;
      /** The upgrade request has a `Tailscale-Funnel-Request` header. The client can also write it. */
      funnel: boolean;
    }
  | { transport: "relay"; peer: "external"; host: null }
  | { transport: "hub"; peer: "external"; host: null }
  /** Through another daemon's host link. */
  | { transport: "routed"; peer: "external"; host: null }
  | { transport: "unknown"; peer: "unknown"; host: null };

export interface PluginHandlerContext {
  paseo: PaseoApi;
  /** Who sent this request. Older daemons leave it out: treat a missing value like `unknown`. */
  caller?: PluginCaller;
}

/** What a subscription handler receives beside its input. */
export interface PluginSubscriptionContext<Event = unknown> extends PluginHandlerContext {
  /**
   * Sends one event to this subscriber. A `Uint8Array` event travels as a binary frame; any other
   * event is JSON and must not contain a `Uint8Array`. Resolves once the event left the plugin
   * process. Events pushed after `signal` aborts are dropped.
   */
  push(event: Event): Promise<void>;
  /** Aborts when the subscriber releases, disconnects, or the plugin stops. */
  signal: AbortSignal;
}

export type PluginSettingsState<Schema extends ZodType> =
  | {
      status: "ready";
      revision: string;
      values: ZodOutput<Schema>;
    }
  | {
      status: "invalid";
      revision: string;
      error: string;
    };

export interface PluginSettings<Schema extends ZodType> {
  read(): Promise<PluginSettingsState<Schema>>;
  subscribe(listener: (state: PluginSettingsState<Schema>) => void | Promise<void>): PluginCleanup;
}

export interface PluginServerContext extends PluginLifecycleRegistration {
  registerSettings<Schema extends ZodType>(
    definition: import("../settings.js").SettingsDefinition<Schema>,
  ): PluginSettings<Schema>;
  /**
   * Serves a subscription.
   *
   * - Returning `undefined` synchronously keeps the subscription open until `signal` aborts.
   * - Returning a `PluginCleanup` function (synchronously or from an `async` handler) keeps the
   *   subscription open until `signal` aborts, then invokes the cleanup once (or immediately if
   *   `signal` already aborted during async setup).
   * - Resolving an `async` handler to `undefined` closes the subscription cleanly; async setup
   *   that should remain open must return its cleanup function.
   * - Throwing synchronously refuses the subscription; rejecting a returned promise closes the
   *   subscription with the error.
   */
  handle<InputSchema extends ZodType, EventSchema extends ZodType>(
    contract: PluginSubscriptionContract<InputSchema, EventSchema>,
    handler: (
      input: ZodOutput<InputSchema>,
      context: PluginSubscriptionContext<PluginWireInput<ZodInput<EventSchema>>>,
    ) => void | PluginCleanup | Promise<void | PluginCleanup>,
  ): void;
  handle<InputSchema extends ZodType, OutputSchema extends ZodType>(
    contract: PluginRpcContract<InputSchema, OutputSchema>,
    handler: (
      input: ZodOutput<InputSchema>,
      context: PluginHandlerContext,
    ) => PluginWireInput<ZodInput<OutputSchema>> | Promise<PluginWireInput<ZodInput<OutputSchema>>>,
  ): void;
  registerProvider(provider: ProviderRegistration): void;
  registerUsageSource(source: UsageSourceRegistration): void;
  registerWorktreeManager(manager: WorktreeManagerRegistration): () => void;
  registerTunnelProvider(provider: TunnelProviderRegistration): () => void;
  notifications: PluginNotifications;
}

export type PluginServerContribution = (server: PluginServerContext) => PluginCleanup;
