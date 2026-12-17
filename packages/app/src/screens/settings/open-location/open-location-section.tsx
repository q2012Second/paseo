import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SettingsSection, SettingsCard, SettingsSelect } from "@/components/settings";
import {
  chatFileOpenLocationUpdate,
  useAppSettings,
  type ChatFileOpenLocation,
  type OpenInSidePanePreferences,
  type PullRequestOpenLocation,
  type ServiceUrlBehavior,
  type WebLinkOpenLocation,
} from "@/hooks/use-settings";

type MainOrSideSource = Exclude<keyof OpenInSidePanePreferences, "chatFiles">;

// Chat files have their own row, drawn between these two groups.
const SOURCES_BEFORE_CHAT_FILES = [
  "explorerFiles",
  "diffs",
] as const satisfies readonly MainOrSideSource[];
const SOURCES_AFTER_CHAT_FILES = [
  "diffFiles",
  "subagents",
] as const satisfies readonly MainOrSideSource[];

const CHAT_FILE_OPEN_LOCATIONS: readonly ChatFileOpenLocation[] = ["main", "side", "card"];

const SERVICE_URL_BEHAVIORS: readonly ServiceUrlBehavior[] = ["ask", "in-app", "external"];

const SERVICE_URL_LABEL_KEYS: Record<ServiceUrlBehavior, string> = {
  ask: "settings.general.serviceUrls.options.ask",
  "in-app": "settings.general.serviceUrls.options.inApp",
  external: "settings.general.serviceUrls.options.external",
};

const WEB_LINK_OPEN_LOCATIONS: readonly WebLinkOpenLocation[] = ["browser", "paseo-local", "paseo"];

const WEB_LINK_LABEL_KEYS: Record<WebLinkOpenLocation, string> = {
  browser: "settings.layout.openInSidePane.sources.webLinks.options.browser",
  "paseo-local": "settings.layout.openInSidePane.sources.webLinks.options.paseoLocal",
  paseo: "settings.layout.openInSidePane.sources.webLinks.options.paseo",
};

type OpenLocationSource = MainOrSideSource | "pullRequests";

function OpenLocationRow({
  source,
  destination,
  allowExplorer,
  onDestinationChange,
}: {
  source: OpenLocationSource;
  destination: PullRequestOpenLocation;
  allowExplorer?: boolean;
  onDestinationChange(source: OpenLocationSource, destination: PullRequestOpenLocation): void;
}) {
  const { t } = useTranslation();
  const options = useMemo(() => {
    const destinations = allowExplorer
      ? (["main", "side", "explorer"] as const)
      : (["main", "side"] as const);
    return destinations.map((value) => ({
      value,
      label: t(`settings.layout.openInSidePane.destinations.${value}`),
    }));
  }, [allowExplorer, t]);
  const change = useCallback(
    (value: PullRequestOpenLocation) => onDestinationChange(source, value),
    [source, onDestinationChange],
  );
  return (
    <SettingsSelect
      label={t(`settings.layout.openInSidePane.sources.${source}.label`)}
      value={destination}
      options={options}
      onValueChange={change}
    />
  );
}

function ChatFileRow() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const options = useMemo(
    () =>
      CHAT_FILE_OPEN_LOCATIONS.map((value) => ({
        value,
        label: t(`settings.layout.openInSidePane.destinations.${value}`),
      })),
    [t],
  );
  const change = useCallback(
    (chatFileOpenLocation: ChatFileOpenLocation) =>
      void updateSettings((current) => chatFileOpenLocationUpdate(current, chatFileOpenLocation)),
    [updateSettings],
  );
  return (
    <SettingsSelect
      label={t("settings.layout.openInSidePane.sources.chatFiles.label")}
      hint={t("settings.layout.openInSidePane.sources.chatFiles.hint")}
      value={settings.chatFileOpenLocation}
      options={options}
      onValueChange={change}
      testID="settings-chat-file-open-location"
    />
  );
}

function ServiceUrlRow() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const options = useMemo(
    () =>
      SERVICE_URL_BEHAVIORS.map((value) => ({ value, label: t(SERVICE_URL_LABEL_KEYS[value]) })),
    [t],
  );
  const change = useCallback(
    (serviceUrlBehavior: ServiceUrlBehavior) => void updateSettings({ serviceUrlBehavior }),
    [updateSettings],
  );
  return (
    <SettingsSelect
      label={t("settings.layout.openInSidePane.sources.serviceUrls.label")}
      value={settings.serviceUrlBehavior}
      options={options}
      onValueChange={change}
    />
  );
}

function WebLinkRow() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const options = useMemo(
    () => WEB_LINK_OPEN_LOCATIONS.map((value) => ({ value, label: t(WEB_LINK_LABEL_KEYS[value]) })),
    [t],
  );
  const change = useCallback(
    (webLinkOpenLocation: WebLinkOpenLocation) => void updateSettings({ webLinkOpenLocation }),
    [updateSettings],
  );
  return (
    <SettingsSelect
      label={t("settings.layout.openInSidePane.sources.webLinks.label")}
      hint={t("settings.layout.openInSidePane.sources.webLinks.hint")}
      value={settings.webLinkOpenLocation}
      options={options}
      onValueChange={change}
      testID="settings-web-link-open-location"
    />
  );
}

/** Where things open: files, diffs, subagents, pull requests, script URLs and web links. Desktop only. */
export function OpenLocationSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const handleDestinationChange = useCallback(
    (source: OpenLocationSource, destination: PullRequestOpenLocation) => {
      if (source === "pullRequests") {
        void updateSettings({ pullRequestOpenLocation: destination });
        return;
      }
      void updateSettings({
        openInSidePane: { ...settings.openInSidePane, [source]: destination === "side" },
      });
    },
    [settings.openInSidePane, updateSettings],
  );
  const renderMainOrSideRow = (source: MainOrSideSource) => (
    <OpenLocationRow
      key={source}
      source={source}
      destination={settings.openInSidePane[source] ? "side" : "main"}
      onDestinationChange={handleDestinationChange}
    />
  );
  return (
    <SettingsSection title={t("settings.layout.openInSidePane.title")}>
      <SettingsCard>
        {SOURCES_BEFORE_CHAT_FILES.map(renderMainOrSideRow)}
        <ChatFileRow />
        {SOURCES_AFTER_CHAT_FILES.map(renderMainOrSideRow)}
        <OpenLocationRow
          source="pullRequests"
          destination={settings.pullRequestOpenLocation}
          allowExplorer
          onDestinationChange={handleDestinationChange}
        />
        <ServiceUrlRow />
        <WebLinkRow />
      </SettingsCard>
    </SettingsSection>
  );
}
