import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  hashKey,
  keepPreviousData,
  notifyManager,
  QueriesObserver,
  QueryObserver,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryKey,
  type QueryClient,
  type QueryObserverOptions,
  type QueryObserverResult,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query";

type QueryFnOption<TQueryFnData, TError, TData, TQueryKey extends QueryKey> = NonNullable<
  UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>["queryFn"]
>;

type Freshness<TQueryFnData> =
  | {
      /**
       * How old the data may get before a mount or a reconnect reads it again.
       * `"untilInvalidated"` waits for a push, or the runtime's repair after a reconnect.
       */
      staleTimeMs: number | "untilInvalidated";
      immutableWhen?: never;
    }
  | {
      staleTimeMs?: never;
      /** Data this accepts is never stale; anything else always is. */
      immutableWhen: (data: TQueryFnData) => boolean;
    };

export type ReadOptions<TQueryFnData, TError, TData, TQueryKey extends QueryKey> = Omit<
  UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  "queryFn" | "staleTime"
> & {
  /**
   * `list` keeps the previous key's data on screen while the next key loads. A host read keeps it
   * only while the host stays the same.
   */
  dataShape: "list" | "value";
} & Freshness<TQueryFnData>;

export type LocalQueryInput<TQueryFnData, TError, TData, TQueryKey extends QueryKey> = ReadOptions<
  TQueryFnData,
  TError,
  TData,
  TQueryKey
> & {
  queryFn: QueryFnOption<TQueryFnData, TError, TData, TQueryKey>;
};

/** A read from this device, such as AsyncStorage or the desktop bridge. Never from a host. */
export function useLocalQuery<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  input: LocalQueryInput<TQueryFnData, TError, TData, TQueryKey>,
  queryClient?: QueryClient,
): UseQueryResult<TData, TError> {
  return useQuery(withFreshness(input), queryClient);
}

export type LocalQueriesInput<TQueryFnData, TData = TQueryFnData> = LocalQueryInput<
  TQueryFnData,
  Error,
  TData,
  QueryKey
>;

/** `useLocalQuery` for a list of device or non-host reads. */
export function useLocalQueries<TQueryFnData, TData = TQueryFnData>(
  inputs: LocalQueriesInput<TQueryFnData, TData>[],
  queryClient?: QueryClient,
): UseQueryResult<TData, Error>[] {
  return useQueries({ queries: inputs.map((input) => withFreshness(input)) }, queryClient);
}

const NO_RESULTS: QueryObserverResult[] = [];
const subscribeNothing = () => () => {};

/**
 * `useLocalQueries` for a component that seldom has something to read. An empty list sets up no
 * observer, which adds up when every chat message mounts one.
 */
export function useSparseLocalQueries<TQueryFnData>(
  inputs: LocalQueriesInput<TQueryFnData>[],
): { data: TQueryFnData | undefined }[] {
  const queryClient = useQueryClient();
  const queries = inputs.map((input) => withFreshness(input) as QueryObserverOptions);
  const isEmpty = queries.length === 0;
  const observer = useMemo(
    () => (isEmpty ? null : new QueriesObserver(queryClient, queries)),
    // A later list goes to the same observer, so the queries it still holds do not mount again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient, isEmpty],
  );
  const subscribe = useCallback(
    (onChange: () => void) =>
      observer?.subscribe(notifyManager.batchCalls(onChange)) ?? subscribeNothing(),
    [observer],
  );
  const getCurrent = () => observer?.getCurrentResult() ?? NO_RESULTS;
  useSyncExternalStore(subscribe, getCurrent, getCurrent);
  useEffect(() => observer?.setQueries(queries));
  // The observer learns of a new list only after this render.
  const [results] = observer?.getOptimisticResult(queries, undefined) ?? [NO_RESULTS];
  return results as { data: TQueryFnData | undefined }[];
}

/** Turns `ReadOptions` into the options React Query takes. */
export function withFreshness<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  input: LocalQueryInput<TQueryFnData, TError, TData, TQueryKey>,
): UseQueryOptions<TQueryFnData, TError, TData, TQueryKey> {
  const { dataShape, staleTimeMs, immutableWhen, ...options } = input;
  if (!immutableWhen && staleTimeMs !== "untilInvalidated" && !Number.isFinite(staleTimeMs)) {
    throw new Error("Fetch queries must declare a finite staleTimeMs.");
  }
  const shaped = {
    ...options,
    ...(dataShape === "list" ? { placeholderData: keepPreviousData } : {}),
  } as UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>;

  if (immutableWhen) {
    return {
      ...shaped,
      refetchOnMount: options.refetchOnMount ?? true,
      staleTime: (query) =>
        query.state.data !== undefined && immutableWhen(query.state.data) ? Infinity : 0,
    };
  }
  if (staleTimeMs === "untilInvalidated") {
    const defaults = untilInvalidated<TQueryFnData, TError, TData, TQueryKey>();
    return {
      ...shaped,
      ...defaults,
      refetchOnMount: options.refetchOnMount ?? defaults.refetchOnMount,
    };
  }
  return { ...shaped, refetchOnMount: options.refetchOnMount ?? "always", staleTime: staleTimeMs };
}

/**
 * Freshness of data that something else keeps current, by push or invalidation: a mount only
 * reads again what was marked stale while nothing observed it.
 */
function untilInvalidated<TQueryFnData, TError, TData, TQueryKey extends QueryKey>(): Pick<
  UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  "refetchOnMount" | "refetchOnReconnect" | "refetchOnWindowFocus" | "staleTime"
> {
  return {
    refetchOnMount: (query) => query.state.isInvalidated,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  };
}

/** Keeps already-shaped query options observed outside React until the returned function is called. */
export function observeQueryOptions<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  queryClient: QueryClient,
  onChange: () => void,
): () => void {
  return new QueryObserver(queryClient, options).subscribe(onChange);
}

/**
 * Watches cache changes for `queryKey` without creating a cache entry or triggering any fetch.
 */
export function observeQueryCacheKey(
  queryKey: QueryKey,
  queryClient: QueryClient,
  onChange: () => void,
): () => void {
  const targetHash = hashKey(queryKey);
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== targetHash) return;
    if (event.type === "added" || event.type === "updated" || event.type === "removed") {
      onChange();
    }
  });
}

/**
 * Keeps a query observed outside React, until the returned function is called. Observing it again
 * after it was invalidated or failed while nothing did reads it again.
 */
export function observeQuery<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  input: LocalQueryInput<TQueryFnData, TError, TData, TQueryKey>,
  queryClient: QueryClient,
  onChange: () => void,
): () => void {
  return observeQueryOptions(
    { ...withFreshness(input), refetchOnMount: true },
    queryClient,
    onChange,
  );
}
