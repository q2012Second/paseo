import type { TFunction } from "i18next";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { WorkspaceTitleSource } from "@/hooks/use-settings";
import { getStatusBucketLabel } from "@/hooks/sidebar-status-view-model";

export function resolveSidebarWorkspacePrimaryLabel(input: {
  workspace: Pick<SidebarWorkspaceEntry, "name" | "currentBranch">;
  workspaceTitleSource: WorkspaceTitleSource;
}): string {
  if (input.workspaceTitleSource === "branch") {
    return input.workspace.currentBranch ?? input.workspace.name;
  }
  return input.workspace.name;
}

export function resolveSidebarWorkspaceAccessibilityLabel(input: {
  workspace: Pick<SidebarWorkspaceEntry, "name" | "currentBranch" | "statusBucket">;
  workspaceTitleSource: WorkspaceTitleSource;
  leadingProjectName?: string | null;
  hostBadgeLabel?: string | null;
  pullRequestLabel?: string | null;
  serviceLabel?: string | null;
  t: TFunction;
}): string {
  return [
    input.leadingProjectName,
    resolveSidebarWorkspacePrimaryLabel(input),
    input.hostBadgeLabel,
    input.pullRequestLabel,
    input.serviceLabel,
    resolveRowStatusLabel(input.workspace.statusBucket, input.t),
  ]
    .filter((label): label is string => Boolean(label))
    .join(", ");
}

export function resolveSidebarChatAccessibilityLabel(input: {
  title: string;
  statusBucket: SidebarWorkspaceEntry["statusBucket"];
  t: TFunction;
}): string {
  const statusLabel = resolveRowStatusLabel(input.statusBucket, input.t);
  return statusLabel ? `${input.title}, ${statusLabel}` : input.title;
}

// An idle row shows no status glyph, so it announces none.
function resolveRowStatusLabel(
  statusBucket: SidebarWorkspaceEntry["statusBucket"],
  t: TFunction,
): string | null {
  return statusBucket === "done" ? null : getStatusBucketLabel(statusBucket, t);
}
