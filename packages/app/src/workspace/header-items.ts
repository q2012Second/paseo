export const WORKSPACE_HEADER_ITEMS = ["openInEditor", "gitActions"] as const;

export type WorkspaceHeaderItemKey = (typeof WORKSPACE_HEADER_ITEMS)[number];

/** Persisted shape. A missing key shows, and keys this app does not know stay stored. */
export interface WorkspaceHeaderItemPreference {
  key: string;
  visible: boolean;
}

export function isWorkspaceHeaderItemVisible(
  preferences: readonly WorkspaceHeaderItemPreference[],
  key: WorkspaceHeaderItemKey,
): boolean {
  return preferences.find((preference) => preference.key === key)?.visible ?? true;
}

export function setWorkspaceHeaderItemVisible(
  preferences: readonly WorkspaceHeaderItemPreference[],
  key: WorkspaceHeaderItemKey,
  visible: boolean,
): WorkspaceHeaderItemPreference[] {
  if (!preferences.some((preference) => preference.key === key)) {
    return [...preferences, { key, visible }];
  }
  return preferences.map((preference) => (preference.key === key ? { key, visible } : preference));
}
