import type { PluginTheme } from "@getpaseo/plugin";
import type {
  PluginWorkspaceBannerContribution,
  PluginWorkspaceBannerProps,
} from "@getpaseo/plugin/client";
import { useMemo } from "react";
import { ScrollView } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { usePluginHostNavigation } from "../host-navigation";
import { pluginThemeMapping, renderNothing, usePluginItemHost } from "../item-host";
import { usePluginOpenScreen } from "../navigation";
import { PluginEnvironmentProvider } from "../popover";
import { useInstalledPlugins } from "../registry";
import { SurfaceErrorBoundary } from "../surface-error-boundary";
import type { InstalledPlugin } from "../types";

/** Tall banners scroll inside this height so they cannot push the tab rail and chat away. */
export const WORKSPACE_BANNER_MAX_HEIGHT = 96;

interface WorkspaceBannerTarget {
  plugin: InstalledPlugin;
  banner: PluginWorkspaceBannerContribution;
}

/**
 * Plugin banners between the workspace header and the tab rail. The host adds no padding or
 * border, so a banner that returns `null` takes no space. The host never focuses a banner.
 */
export function PluginWorkspaceBanners({
  serverId,
  workspaceId,
}: {
  serverId: string;
  workspaceId: string;
}) {
  const installed = useInstalledPlugins();
  const targets = useMemo<WorkspaceBannerTarget[]>(
    () =>
      installed
        .filter((plugin) => plugin.serverId === serverId)
        .flatMap((plugin) => plugin.workspaceBanners.map((banner) => ({ plugin, banner }))),
    [installed, serverId],
  );
  if (targets.length === 0) return null;
  return (
    <ScrollView
      key={workspaceId}
      style={styles.container}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
      testID="plugin-workspace-banners"
    >
      {targets.map(({ plugin, banner }) => (
        <ThemedWorkspaceBannerHost
          key={`${plugin.id}/${banner.id}`}
          plugin={plugin}
          banner={banner}
          workspaceId={workspaceId}
          uniProps={pluginThemeMapping}
        />
      ))}
    </ScrollView>
  );
}

function WorkspaceBannerHost({
  plugin,
  banner,
  workspaceId,
  theme,
}: {
  plugin: InstalledPlugin;
  banner: PluginWorkspaceBannerContribution;
  workspaceId: string;
  theme: PluginTheme;
}) {
  const { environment, props: hostProps } = usePluginItemHost(plugin, theme);
  const navigation = usePluginHostNavigation(plugin.serverId);
  const openScreen = usePluginOpenScreen(plugin);
  const props = useMemo<PluginWorkspaceBannerProps>(
    () => ({ ...hostProps, navigation, workspaceId, openScreen }),
    [hostProps, navigation, openScreen, workspaceId],
  );
  const Banner = banner.Component;
  return (
    <SurfaceErrorBoundary
      installation={plugin}
      resetKey={workspaceId}
      Surface={Banner}
      renderError={renderNothing}
    >
      <PluginEnvironmentProvider environment={environment}>
        <Banner {...props} />
      </PluginEnvironmentProvider>
    </SurfaceErrorBoundary>
  );
}

const ThemedWorkspaceBannerHost = withUnistyles(WorkspaceBannerHost);

const styles = StyleSheet.create({
  container: {
    width: "100%",
    maxHeight: WORKSPACE_BANNER_MAX_HEIGHT,
    flexGrow: 0,
    flexShrink: 0,
  },
});
