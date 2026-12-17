import { classifyLink } from "@getpaseo/protocol/link-classification";
import { getIsElectron } from "@/constants/platform";
import { queryClient } from "@/data/query-client";
import { openUrlInWorkspaceBrowser } from "@/desktop/browser/open-url-in-workspace";
import {
  APP_SETTINGS_QUERY_KEY,
  DEFAULT_CLIENT_SETTINGS,
  type AppSettings,
  type WebLinkOpenLocation,
} from "@/hooks/use-settings/storage";
import { isLocalWebAddress } from "@/utils/local-web-address";
import type { WorkspaceRef } from "@/workspace/ref";

export interface WebLinkPressOptions {
  /** Command (Mac) or Ctrl held during the press. */
  invertWebLinkTarget: boolean;
}

export const PLAIN_WEB_LINK_PRESS: WebLinkPressOptions = { invertWebLinkTarget: false };

export type WebLinkTarget = "paseo" | "browser";

export interface ResolveWebLinkTargetInput {
  setting: WebLinkOpenLocation;
  url: string;
  /** Command (Mac) or Ctrl held: open the other way. */
  invert: boolean;
}

export function resolveWebLinkTarget({
  setting,
  url,
  invert,
}: ResolveWebLinkTargetInput): WebLinkTarget {
  const opensInPaseo = setting === "paseo" || (setting === "paseo-local" && isLocalWebAddress(url));
  return opensInPaseo !== invert ? "paseo" : "browser";
}

// Plugin surfaces mount their own query client, so the app's client is the one that holds settings.
function readWebLinkOpenLocation(): WebLinkOpenLocation {
  return (
    queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY)?.webLinkOpenLocation ??
    DEFAULT_CLIENT_SETTINGS.webLinkOpenLocation
  );
}

/**
 * Opens an http(s) link in a Paseo tab of the workspace when the desktop setting asks for it, the
 * same way the link menu's "Open in Paseo" does. False when the caller should use the browser.
 */
export function openWebLinkInPaseo(input: {
  url: string;
  workspace: WorkspaceRef | undefined;
  /** The link menu offers "Open in Paseo" only with a workspace root, so a click needs one too. */
  workspaceRoot: string | undefined;
  press: WebLinkPressOptions;
}): boolean {
  const { workspace } = input;
  if (!getIsElectron() || !workspace || !input.workspaceRoot) return false;
  const classified = classifyLink(input.url);
  if (classified.kind !== "web") return false;
  const target = resolveWebLinkTarget({
    setting: readWebLinkOpenLocation(),
    url: classified.url,
    invert: input.press.invertWebLinkTarget,
  });
  if (target !== "paseo") return false;
  openUrlInWorkspaceBrowser({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    url: classified.url,
  });
  return true;
}
