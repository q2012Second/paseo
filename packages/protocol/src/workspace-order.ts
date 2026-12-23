export interface WorkspaceOrderInput {
  newestFirst: readonly string[];
  storedOrder: readonly string[];
}

/**
 * The display order of a project's workspaces: ids that the stored order does not hold come
 * first, then the stored order. Stored ids that are not in `newestFirst` are left out.
 */
export function orderWorkspaceIds({ newestFirst, storedOrder }: WorkspaceOrderInput): string[] {
  const stored = new Set(storedOrder);
  const present = new Set(newestFirst);
  return [
    ...newestFirst.filter((id) => !stored.has(id)),
    ...storedOrder.filter((id) => present.has(id)),
  ];
}
