import type { Locator, Page } from "@playwright/test";
import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { visibleComposerLocator } from "../support/helpers/composer";
import {
  clickNewTerminal,
  expectAgentTabActive,
  terminalSurfaceLocator,
} from "../support/helpers/launcher";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { allowPermission, waitForPermissionPrompt } from "../support/helpers/permissions";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import {
  chatRow,
  expectMobileAgentSidebarHidden,
  expectMobileAgentSidebarVisible,
  nestedChats,
  nestedWorkspaces,
  openMobileAgentSidebar,
  openWorkspaceSidebarKebab,
  selectSidebarGrouping,
  workspaceFold,
  workspaceFoldCount,
  workspaceFoldNeedsInput,
} from "../support/helpers/sidebar";
import {
  detachSubagentFromTrack,
  expectSubagentRowGone,
  openSubagentsTrack,
} from "../support/helpers/subagents";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

async function addChat(
  workspace: SeededWorkspace,
  input: { title: string; parentId?: string; initialPrompt?: string },
): Promise<string> {
  const agent = await workspace.client.createAgent({
    provider: "mock",
    model: "e2e-fast-stream",
    modeId: "load-test",
    cwd: workspace.repoPath,
    workspaceId: workspace.workspaceId,
    title: input.title,
    initialPrompt: input.initialPrompt,
    labels: input.parentId ? { [PARENT_AGENT_ID_LABEL]: input.parentId } : undefined,
  });
  return agent.id;
}

function workspaceRow(page: Page, workspaceId: string): Locator {
  return page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspaceId}`);
}

/** The chat rows nested at any level under a workspace, top to bottom. */
async function expectChatRows(page: Page, workspaceId: string, agentIds: string[]) {
  await expect
    .poll(() =>
      nestedWorkspaces(page, workspaceId)
        .locator('[data-testid^="sidebar-chat-row-"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid"))),
    )
    .toEqual(agentIds.map((agentId) => `sidebar-chat-row-${agentId}`));
}

async function expectOpenRow(page: Page, open: Locator, others: Locator[]) {
  await expect(open).toHaveAttribute("aria-selected", "true");
  for (const other of others) await expect(other).toHaveAttribute("aria-selected", "false");
  await expect(visibleComposerLocator(page)).toBeVisible();
}

test.describe("Chats in the sidebar", () => {
  test.describe.configure({ timeout: 120_000 });

  let workspace: SeededWorkspace;
  let workspaceId: string;
  let mainId: string;

  test.beforeEach(async () => {
    workspace = await seedWorkspace({ repoPrefix: "sidebar-chats-", title: "Coordinator" });
    workspaceId = workspace.workspaceId;
    mainId = await addChat(workspace, { title: "Main chat" });
  });

  test.afterEach(async () => {
    await workspace?.cleanup();
  });

  test("every further chat gets a row as soon as the host creates it", async ({ page }) => {
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    await waitForSidebarHydration(page);
    await expect(workspaceRow(page, workspaceId)).toBeVisible();
    await expect(workspaceFold(page, workspaceId)).toHaveCount(0);

    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    await expectChatRows(page, workspaceId, [childId]);
    await expect(chatRow(page, childId)).toHaveText("Child chat");
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("1");

    const secondId = await addChat(workspace, { title: "Second chat" });
    await expectChatRows(page, workspaceId, [secondId, childId]);
    const grandchildId = await addChat(workspace, { title: "Grandchild", parentId: childId });
    await expectChatRows(page, workspaceId, [secondId, childId, grandchildId]);
    await expect(
      nestedChats(page, childId).getByTestId(`sidebar-chat-row-${grandchildId}`),
    ).toBeVisible();
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("3");
    await expect(chatRow(page, mainId)).toHaveCount(0);
  });

  test("a chat row opens its chat and the workspace row leads back to the main chat", async ({
    page,
  }) => {
    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    const parentRow = workspaceRow(page, workspaceId);
    const childRow = chatRow(page, childId);
    await expectOpenRow(page, parentRow, [childRow]);

    await childRow.click();
    await expectAgentTabActive(page, childId);
    await expectOpenRow(page, childRow, [parentRow]);

    await parentRow.click();
    await expectAgentTabActive(page, mainId);
    await expectOpenRow(page, parentRow, [childRow]);

    await test.step("Mark as unread keeps the open chat's highlight and the way back", async () => {
      await childRow.click();
      await expectAgentTabActive(page, childId);
      await openWorkspaceSidebarKebab(page, workspaceId);
      await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
      await expect(parentRow.getByTestId("workspace-status-indicator-attention")).toBeVisible();
      await expectOpenRow(page, childRow, [parentRow]);

      await parentRow.click();
      await expectAgentTabActive(page, mainId);
      await expectOpenRow(page, parentRow, [childRow]);
    });

    await test.step("a focused terminal stays", async () => {
      await clickNewTerminal(page);
      await expect(terminalSurfaceLocator(page)).toBeVisible({ timeout: 30_000 });
      await expect(parentRow).toHaveAttribute("aria-selected", "true");
      await parentRow.click();
      await expect(page.locator('[data-testid^="workspace-tab-terminal_"]')).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(terminalSurfaceLocator(page)).toBeVisible();
    });
  });

  test("a child's permission request marks the parent until it is answered", async ({ page }) => {
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    await waitForSidebarHydration(page);
    const childId = await addChat(workspace, {
      title: "Asking child",
      parentId: mainId,
      initialPrompt: "Emit synthetic plan approval.",
    });
    const parentRow = workspaceRow(page, workspaceId);
    const fold = workspaceFold(page, workspaceId);
    const mark = workspaceFoldNeedsInput(page, workspaceId);
    const waitingStatus = parentRow.getByTestId("workspace-status-indicator-needs_input");

    await expect(mark).toBeVisible();
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("1");
    await expect(fold).toHaveAccessibleName(/, 1, Needs input$/);
    await expect(
      chatRow(page, childId).getByTestId("workspace-status-indicator-needs_input"),
    ).toBeVisible();
    await expect(waitingStatus).toHaveCount(0);

    await fold.click();
    await expect(chatRow(page, childId)).toHaveCount(0);
    await expect(mark).toBeVisible();
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("1");
    await expect(waitingStatus).toBeVisible();
    await fold.click();

    await chatRow(page, childId).click();
    await expectAgentTabActive(page, childId);
    await waitForPermissionPrompt(page);
    await allowPermission(page);
    await expect(mark).toHaveCount(0);
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("1");
    await fold.click();
    await expect(waitingStatus).toHaveCount(0);
  });

  test("the arrow folds the chats, keeps the count and survives a reload", async ({ page }) => {
    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    const grandchildId = await addChat(workspace, { title: "Grandchild", parentId: childId });
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    const fold = workspaceFold(page, workspaceId);
    const parentRow = workspaceRow(page, workspaceId);
    await expectChatRows(page, workspaceId, [childId, grandchildId]);
    await expectAgentTabActive(page, mainId);
    const urlBefore = page.url();

    await fold.click();
    await expectChatRows(page, workspaceId, []);
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("2");
    expect(page.url()).toBe(urlBefore);
    await expectAgentTabActive(page, mainId);

    await page.reload();
    await waitForSidebarHydration(page);
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("2");
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expectChatRows(page, workspaceId, []);

    await fold.click();
    await expectChatRows(page, workspaceId, [childId, grandchildId]);
    await expect(parentRow).toHaveAttribute("aria-selected", "true");
    expect(page.url()).toBe(urlBefore);
  });

  test("a detached grandchild moves under the workspace row", async ({ page }) => {
    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    const grandchildId = await addChat(workspace, { title: "Grandchild", parentId: childId });
    await openAgentRoute(page, { workspaceId, agentId: childId });
    await expectChatRows(page, workspaceId, [childId, grandchildId]);
    await expectAgentTabActive(page, childId);

    await openSubagentsTrack(page);
    await detachSubagentFromTrack(page, grandchildId);

    await expectSubagentRowGone(page, grandchildId);
    await expect(nestedChats(page, childId)).toHaveCount(0);
    await expectChatRows(page, workspaceId, [grandchildId, childId]);
    await expect(workspaceFoldCount(page, workspaceId)).toHaveText("2");
  });

  test("pinned, status and ungrouped lists show and open the chats too", async ({ page }) => {
    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    const parentRow = workspaceRow(page, workspaceId);
    const childRow = chatRow(page, childId);

    async function expectListOpensChats(list: Locator) {
      await expect(list.getByTestId(`sidebar-chat-row-${childId}`)).toBeVisible();
      await childRow.click();
      await expectAgentTabActive(page, childId);
      await expectOpenRow(page, childRow, [parentRow]);
      await parentRow.click();
      await expectAgentTabActive(page, mainId);
      await expectOpenRow(page, parentRow, [childRow]);
    }

    const statusGroups = page.locator('[data-testid^="sidebar-status-group-rows-"]');
    await selectSidebarGrouping(page, "status");
    await expectListOpensChats(statusGroups);
    await selectSidebarGrouping(page, "none");
    await expectListOpensChats(statusGroups);

    const pinned = page.getByTestId("sidebar-pinned-section");
    await workspace.client.setWorkspacePinned(workspaceId, true);
    await expectListOpensChats(pinned);
    await selectSidebarGrouping(page, "project");
    await expectListOpensChats(pinned);
  });

  test("a chat row does nothing while workspaces are being selected", async ({ page }) => {
    const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
    await openAgentRoute(page, { workspaceId, agentId: mainId });
    await expectAgentTabActive(page, mainId);
    await workspaceRow(page, workspaceId).click({ modifiers: ["Shift"] });
    const count = page.getByTestId("workspace-selection-count");
    await expect(count).toHaveText("1 selected");

    await chatRow(page, childId).click();
    await chatRow(page, childId).click({ modifiers: ["Shift"] });
    await expect(count).toHaveText("1 selected");
    await expectAgentTabActive(page, mainId);

    await page.getByTestId("workspace-selection-exit").click();
    await chatRow(page, childId).click();
    await expectAgentTabActive(page, childId);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("a tap on a chat row closes the sidebar and shows the chat", async ({ page }) => {
      const childId = await addChat(workspace, { title: "Child chat", parentId: mainId });
      await gotoAppShell(page);
      await openMobileAgentSidebar(page);
      await expectMobileAgentSidebarVisible(page);

      await chatRow(page, childId).tap();
      await expectMobileAgentSidebarHidden(page);
      await expect(visibleComposerLocator(page)).toBeVisible();

      await openMobileAgentSidebar(page);
      await expectMobileAgentSidebarVisible(page);
      await expect(chatRow(page, childId)).toHaveAttribute("aria-selected", "true");
    });
  });
});
