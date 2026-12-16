import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useAppSettings } from "@/hooks/use-settings";
import {
  WORKSPACE_HEADER_ITEMS,
  isWorkspaceHeaderItemVisible,
  setWorkspaceHeaderItemVisible,
  type WorkspaceHeaderItemKey,
  type WorkspaceHeaderItemPreference,
} from "@/workspace/header-items";

interface WorkspaceHeaderItemRowProps {
  itemKey: WorkspaceHeaderItemKey;
  label: string;
  preferences: readonly WorkspaceHeaderItemPreference[];
  onSetVisible: (key: WorkspaceHeaderItemKey, visible: boolean) => void;
}

function WorkspaceHeaderItemRow({
  itemKey,
  label,
  preferences,
  onSetVisible,
}: WorkspaceHeaderItemRowProps) {
  const handleValueChange = useCallback(
    (visible: boolean) => onSetVisible(itemKey, visible),
    [itemKey, onSetVisible],
  );
  return (
    <SettingsRow label={label} testID={`workspace-header-item-${itemKey}`}>
      <Switch
        value={isWorkspaceHeaderItemVisible(preferences, itemKey)}
        onValueChange={handleValueChange}
        accessibilityLabel={label}
        testID={`workspace-header-toggle-${itemKey}`}
      />
    </SettingsRow>
  );
}

/** Settings › Appearance: which optional controls the workspace header shows. */
export function WorkspaceHeaderSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const preferences = settings.workspaceHeaderItems;

  const handleSetVisible = useCallback(
    (key: WorkspaceHeaderItemKey, visible: boolean) => {
      void updateSettings((current) => ({
        workspaceHeaderItems: setWorkspaceHeaderItemVisible(
          current.workspaceHeaderItems,
          key,
          visible,
        ),
      }));
    },
    [updateSettings],
  );

  return (
    <SettingsSection
      title={t("settings.appearance.workspaceHeader.title")}
      info={t("settings.appearance.workspaceHeader.description")}
    >
      <SettingsCard>
        {WORKSPACE_HEADER_ITEMS.map((key) => (
          <WorkspaceHeaderItemRow
            key={key}
            itemKey={key}
            label={t(`settings.appearance.workspaceHeader.${key}`)}
            preferences={preferences}
            onSetVisible={handleSetVisible}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
