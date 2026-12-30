import type { EvaluatedPlugin } from "./types";

/** What a plugin contributes before it registers anything. */
export function emptyPluginContributions(): Omit<EvaluatedPlugin, "id" | "cleanup"> {
  return {
    surfaces: [],
    settingsScreens: [],
    sidebarViews: [],
    sidebarItems: { header: [], footer: [] },
    legacySidebarItems: [],
    workspaceRowBadgeItems: [],
    projectHeaderItems: [],
    workspaceRowFilters: [],
    agentTabCloseRules: [],
    filePanels: [],
    composerItems: [],
    composerPillItems: [],
    newWorkspaceItems: [],
    workspacePanels: [],
    actions: [],
    keybindings: [],
    commandCenterItems: [],
    clientSlashCommands: [],
    attachmentSources: [],
    themes: [],
    chatFooterItems: [],
    workspaceBanners: [],
    codeBlockRenderers: [],
    markdownMatchers: [],
    timelineTransformers: [],
    timelineRenderers: [],
    notificationOpenHandlers: [],
  };
}
