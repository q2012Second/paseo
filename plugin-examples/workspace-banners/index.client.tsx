import { useMemo, useSyncExternalStore } from "react";
import type { PluginClientContext, PluginWorkspaceBannerProps } from "@getpaseo/plugin/client";
import { StyleSheet, Text, View } from "react-native";

const shown = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function toggle(workspaceId: string) {
  if (!shown.delete(workspaceId)) shown.add(workspaceId);
  for (const listener of listeners) listener();
}

function BuildBanner({ workspaceId, theme }: PluginWorkspaceBannerProps) {
  const styles = useMemo(() => createStyles(theme), [theme]);
  const visible = useSyncExternalStore(subscribe, () => shown.has(workspaceId));
  if (!visible) return null;
  return (
    <View style={styles.banner}>
      <Text style={styles.text}>Build running for {workspaceId}</Text>
    </View>
  );
}

function createStyles(theme: PluginWorkspaceBannerProps["theme"]) {
  return StyleSheet.create({
    banner: {
      padding: 8,
      backgroundColor: theme.colors.surface1,
    },
    text: {
      color: theme.colors.foreground,
    },
  });
}

export default function contribute(client: PluginClientContext) {
  // Phones, narrow windows and focus mode show no banner; the Command Center works everywhere.
  const stopCommand = client.addCommandCenterItem({
    id: "toggle-build-banner",
    title: "Toggle build status",
    icon: "Scan",
    context: "workspace",
    onSelect({ workspace }) {
      toggle(workspace.id);
    },
  });
  if (!client.addWorkspaceBanner) return stopCommand;
  const stopBanner = client.addWorkspaceBanner({ id: "build", Component: BuildBanner });
  return () => {
    stopBanner();
    stopCommand();
  };
}
