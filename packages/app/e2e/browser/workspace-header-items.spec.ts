import { expect, test } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { makeWorkspacePrimaryGitActionCommit } from "../support/helpers/command-center-workspace-actions";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace } from "../support/helpers/seed-client";
import { clickSettingsBackToWorkspace, openSettingsSection } from "../support/helpers/settings";

test("each header control hides with its switch and comes back", async ({ page }) => {
  // The GitHub remote gives Open in editor a target without the desktop app.
  const workspace = await seedWorkspace({
    repoPrefix: "workspace-header-items-",
    repo: { withRemote: true, originUrl: "https://github.com/example/example.git" },
  });
  const openInEditor = page.getByTestId("workspace-open-in-editor-primary").filter({
    visible: true,
  });
  const gitActions = page.getByTestId("changes-primary-cta").filter({ visible: true });

  async function setVisible(name: string, visible: boolean): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, "appearance");
    const control = page.getByRole("switch", { name, exact: true });
    await control.click();
    await expect(control).toBeChecked({ checked: visible });
    await clickSettingsBackToWorkspace(page);
  }

  try {
    await makeWorkspacePrimaryGitActionCommit(workspace);
    await gotoAppShell(page);
    await gotoWorkspace(page, workspace.workspaceId);
    await expect(openInEditor).toBeVisible({ timeout: 30_000 });
    await expect(gitActions).toBeVisible();

    await setVisible("Git actions", false);
    await expect(openInEditor).toBeVisible();
    await expect(gitActions).toHaveCount(0);

    await setVisible("Open in editor", false);
    await expect(
      page.getByTestId("workspace-header-title").filter({ visible: true }),
    ).toBeVisible();
    await expect(openInEditor).toHaveCount(0);

    await setVisible("Git actions", true);
    await expect(gitActions).toBeVisible();
    await expect(openInEditor).toHaveCount(0);
  } finally {
    await workspace.cleanup();
  }
});
