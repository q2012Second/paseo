import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { installLocalDesktopHost } from "../support/helpers/local-desktop-host";
import { buildAgentRoute } from "../support/helpers/mock-agent";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";
import { withInstalledDirectoryPlugins } from "../support/helpers/plugin-fixture";
import { seedWorkspace } from "../support/helpers/seed-client";

const PLUGIN_ID = "back-swipe-e2e";

const PLUGIN_SOURCE = `import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { ComposerPill, Modal } from "@getpaseo/plugin/client/ui";

function BoardScreen({ theme }) {
  const [open, setOpen] = React.useState(false);
  const text = { color: theme.colors.foreground };
  return (
    <View testID="board-screen" style={{ flex: 1, padding: 24, gap: 24 }}>
      <Text testID="board-text" style={text}>Board screen</Text>
      <ScrollView horizontal testID="board-columns" style={{ width: 400, flexGrow: 0 }}>
        {Array.from({ length: 12 }, (_, index) => (
          <View key={index} style={{ width: 200, height: 120 }}>
            <Text style={text}>{"Column " + index}</Text>
          </View>
        ))}
      </ScrollView>
      <Pressable accessibilityRole="button" accessibilityLabel="Open card" onPress={() => setOpen(true)}>
        <Text style={text}>Open card</Text>
      </Pressable>
      <Modal title="Card" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <Text testID="card-details" style={text}>Card details</Text>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function BoardPill({ openScreen }) {
  return <ComposerPill icon="ListChecks" label="Board" onPress={() => openScreen({ screenId: "board" })} />;
}

export default function contribute(client) {
  client.addScreen({ id: "board", title: "Board", Component: BoardScreen });
  client.addComposerPillItem({ id: "board", title: "Board", Component: BoardPill });
  return () => {};
}
`;

/** One swipe of 480 px over the element, after the pause that ends the swipe before it. */
async function swipe(page: Page, over: Locator, direction: "left" | "right") {
  await over.hover();
  await page.waitForTimeout(400);
  for (let index = 0; index < 12; index += 1) {
    await page.mouse.wheel(direction === "right" ? -40 : 40, 0);
  }
}

function expectScrollLeft(list: Locator) {
  return expect.poll(() => list.evaluate((element) => element.scrollLeft));
}

test("a two-finger swipe goes back from a plugin screen and its window in the desktop app", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const workspace = await seedWorkspace({ repoPrefix: "plugin-back-swipe-" });
  try {
    const agent = await workspace.client.createAgent({
      provider: "mock",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Back swipe",
      model: "e2e-fast-stream",
      modeId: "load-test",
    });
    await withInstalledDirectoryPlugins([{ id: PLUGIN_ID, source: PLUGIN_SOURCE }], async () => {
      await installLocalDesktopHost(page, workspace.repoPath);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoAppShell(page);
      await approveClientPluginsInUi(page, [PLUGIN_ID]);
      await page.goto(buildAgentRoute(workspace.workspaceId, agent.id));

      const pill = page.getByRole("button", { name: "Board", exact: true });
      const screen = page.getByTestId("board-screen");
      await expect(pill).toBeVisible();
      const chatUrl = page.url();

      await test.step("a swipe goes back to the chat it was opened from", async () => {
        await pill.click();
        await swipe(page, page.getByTestId("board-text"), "right");
        await expect(pill).toBeVisible();
        await expect(page).toHaveURL(chatUrl);
      });

      await test.step("the close button still goes back", async () => {
        await pill.click();
        await expect(screen).toBeVisible();
        await page.getByTestId("plugin-surface-close").click();
        await expect(pill).toBeVisible();
        await expect(page).toHaveURL(chatUrl);
      });

      await test.step("a list that scrolls sideways keeps the swipe", async () => {
        await pill.click();
        const columns = page.getByTestId("board-columns");
        await swipe(page, columns, "left");
        await expectScrollLeft(columns).toBeGreaterThan(0);
        await swipe(page, columns, "right");
        await expectScrollLeft(columns).toBe(0);
        await expect(screen).toBeVisible();
      });

      await test.step("a swipe over the window closes only the window", async () => {
        await page.getByRole("button", { name: "Open card", exact: true }).click();
        const details = page.getByTestId("card-details");
        await swipe(page, details, "right");
        await expect(details).toHaveCount(0);
        await expect(screen).toBeVisible();

        await swipe(page, page.getByTestId("board-text"), "right");
        await expect(pill).toBeVisible();
        await expect(page).toHaveURL(chatUrl);
      });
    });
  } finally {
    await workspace.cleanup().catch(() => undefined);
  }
});
