import type { PluginClientSnapshot } from "@getpaseo/plugin/client/host";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { createPluginClientStateSource } from "../client-state/source";
import { useInstalledPlugins } from "../registry";
import type { InstalledPlugin } from "../types";
import { areStringSetsEqual } from "@/utils/string-set-equality";
import { hasWorkspaceRowFilters, hiddenWorkspaceKeys } from "./model";

const NO_HIDDEN_KEYS: ReadonlySet<string> = new Set();
const noop = () => undefined;

interface HiddenKeysCache {
  plugins: readonly InstalledPlugin[];
  snapshot: PluginClientSnapshot;
  keys: ReadonlySet<string>;
}

/**
 * Keys (`<serverId>:<workspaceId>`) that installed plugin filters hide from the sidebar list.
 * With no filter installed it reads no snapshot and returns one stable empty set. While disabled
 * it does not subscribe and returns the last computed set.
 */
export function usePluginHiddenWorkspaceKeys({
  enabled,
}: {
  enabled: boolean;
}): ReadonlySet<string> {
  const plugins = useInstalledPlugins();
  const hasFilters = hasWorkspaceRowFilters(plugins);
  const active = enabled && hasFilters;
  const source = useMemo(() => createPluginClientStateSource(), []);
  const cache = useRef<HiddenKeysCache | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => (active ? source.subscribe(listener) : noop),
    [active, source],
  );
  const getSnapshot = useCallback((): ReadonlySet<string> => {
    if (!hasFilters) return NO_HIDDEN_KEYS;
    if (!active) return cache.current?.keys ?? NO_HIDDEN_KEYS;
    const snapshot = source.getSnapshot();
    const previous = cache.current;
    if (previous && previous.plugins === plugins && previous.snapshot === snapshot) {
      return previous.keys;
    }
    const next = hiddenWorkspaceKeys(plugins, snapshot);
    const keys = previous && areStringSetsEqual(previous.keys, next) ? previous.keys : next;
    cache.current = { plugins, snapshot, keys };
    return keys;
  }, [active, hasFilters, plugins, source]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
