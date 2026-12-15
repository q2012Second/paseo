import type { PluginTheme } from "@getpaseo/plugin";
import type {
  PluginProjectHeaderItemProps,
  PluginProjectHeaderNamePress,
} from "@getpaseo/plugin/client";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { withUnistyles } from "react-native-unistyles";
import type { WorkspaceStructureHostPlacement } from "@/projects/workspace-structure";
import { entityRefs } from "../client-state/refs";
import { usePluginHostNavigation } from "../host-navigation";
import { pluginThemeMapping, renderNothing, usePluginItemHost } from "../item-host";
import { PluginEnvironmentProvider } from "../popover";
import { useInstalledPlugins } from "../registry";
import { SurfaceErrorBoundary } from "../surface-error-boundary";
import type { InstalledPlugin, PluginProjectHeaderItemContribution } from "../types";
import { ProjectHeaderItemTitleContext } from "./kit";
import {
  pickProjectHeaderNameClaim,
  projectHeaderItemKey,
  withProjectHeaderClaim,
  type ProjectHeaderClaims,
} from "./model";

export interface ProjectHeaderItemTarget {
  /** Unique per plugin item on one host placement of the project. */
  key: string;
  plugin: InstalledPlugin;
  item: PluginProjectHeaderItemContribution;
  placement: WorkspaceStructureHostPlacement;
}

export type ClaimItem = (key: string, claim: PluginProjectHeaderNamePress | null) => void;

const NO_CLAIMS: ProjectHeaderClaims = new Map();

/** The plugin items that draw on this project's header: one per plugin item and host placement. */
function useProjectHeaderTargets(
  hosts: readonly WorkspaceStructureHostPlacement[],
): ProjectHeaderItemTarget[] {
  const installed = useInstalledPlugins();
  return useMemo(
    () => installed.flatMap((plugin) => pluginTargets(plugin, hosts)),
    [installed, hosts],
  );
}

function pluginTargets(
  plugin: InstalledPlugin,
  hosts: readonly WorkspaceStructureHostPlacement[],
): ProjectHeaderItemTarget[] {
  const placements = hosts.filter((placement) => placement.serverId === plugin.serverId);
  return placements.flatMap((placement) =>
    plugin.projectHeaderItems.map((item) => ({
      key: projectHeaderItemKey(placement, plugin.id, item.id),
      plugin,
      item,
      placement,
    })),
  );
}

/** The header's plugin items, and the name press that one of them may have taken over. */
export function useProjectHeaderItems(hosts: readonly WorkspaceStructureHostPlacement[]) {
  const targets = useProjectHeaderTargets(hosts);
  const [claims, setClaims] = useState(NO_CLAIMS);
  const claimItem = useCallback<ClaimItem>((key, claim) => {
    setClaims((current) => withProjectHeaderClaim(current, key, claim));
  }, []);
  const nameClaim = useMemo(
    () =>
      pickProjectHeaderNameClaim(
        targets.map((target) => target.key),
        claims,
      ),
    [targets, claims],
  );
  return { targets, nameClaim, claimItem };
}

/**
 * Plugin items in a project header, before its "+" button. No wrapper views: an item that renders
 * nothing must leave no gap behind it.
 */
export const PluginProjectHeaderItems = memo(function PluginProjectHeaderItems({
  targets,
  displayName,
  claimItem,
}: {
  targets: readonly ProjectHeaderItemTarget[];
  displayName: string;
  claimItem: ClaimItem;
}) {
  return targets.map((target) => (
    <ThemedProjectHeaderItemHost
      key={target.key}
      target={target}
      displayName={displayName}
      claimItem={claimItem}
      uniProps={pluginThemeMapping}
    />
  ));
});

function ProjectHeaderItemHost({
  target: { key, plugin, item, placement },
  displayName,
  claimItem,
  theme,
}: {
  target: ProjectHeaderItemTarget;
  displayName: string;
  claimItem: ClaimItem;
  theme: PluginTheme;
}) {
  const { environment, props: hostProps } = usePluginItemHost(plugin, theme);
  const navigation = usePluginHostNavigation(placement.serverId);
  const claimNamePress = useCallback(
    (claim: PluginProjectHeaderNamePress | null) => claimItem(key, claim),
    [claimItem, key],
  );
  const releaseClaim = useCallback(() => claimItem(key, null), [claimItem, key]);
  // The error fallback replaces the item, so the item's own cleanup may not have released.
  const renderFailed = useCallback(() => <ReleaseClaim release={releaseClaim} />, [releaseClaim]);
  useEffect(() => releaseClaim, [releaseClaim]);
  const props = useMemo<PluginProjectHeaderItemProps>(
    () => ({
      ...hostProps,
      navigation,
      project: {
        ref: entityRefs.project(placement.serverId, placement.projectId),
        id: placement.projectId,
        rootPath: placement.iconWorkingDir,
        displayName,
      },
      claimNamePress,
    }),
    [hostProps, navigation, placement, displayName, claimNamePress],
  );
  const title = plugin.i18n.resolve(item.title, plugin.locale);
  const Item = item.Component;
  return (
    <SurfaceErrorBoundary installation={plugin} Surface={Item} renderError={renderFailed}>
      <PluginEnvironmentProvider environment={environment}>
        <ProjectHeaderItemTitleContext.Provider value={title}>
          <Item {...props} />
        </ProjectHeaderItemTitleContext.Provider>
      </PluginEnvironmentProvider>
    </SurfaceErrorBoundary>
  );
}

function ReleaseClaim({ release }: { release: () => void }) {
  useEffect(() => release(), [release]);
  return renderNothing();
}

const ThemedProjectHeaderItemHost = withUnistyles(ProjectHeaderItemHost);
