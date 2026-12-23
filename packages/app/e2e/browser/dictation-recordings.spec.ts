import { expect, type Page } from "../support/fixtures";
import {
  closeWorkspaceAgentTab,
  createMockIdleAgent,
  openWorkspaceWithAgents,
  selectWorkspaceAgentTab,
  type ArchiveTabAgent,
} from "../support/helpers/archive-tab";
import {
  expectComposerText,
  submitMessage,
  visibleComposerLocator,
} from "../support/helpers/composer";
import { installDaemonWebSocketGate } from "../support/helpers/daemon-websocket-gate";
import {
  cancelRecording,
  clickUnsentAction,
  dictationLiveText,
  dictationTest as test,
  insertTranscription,
  insertTranscriptionAndSend,
  installSyntheticMicrophone,
  readRecordedSeconds,
  recordUntil,
  sayWord,
  startRecording,
  unsentRecordings,
} from "../support/helpers/dictation";
import { clickNewChat, gotoWorkspace } from "../support/helpers/launcher";
import {
  openAgentRoute,
  seedMockAgentWorkspace,
  type MockAgentWorkspace,
} from "../support/helpers/mock-agent";
import { waitForPermissionPrompt } from "../support/helpers/permissions";
import { waitForQuestionPrompt } from "../support/helpers/questions";
import { seedWorkspace } from "../support/helpers/seed-client";

test.describe.configure({ timeout: 120_000 });

test.beforeEach(async ({ page, speech }) => {
  speech.reset();
  await installSyntheticMicrophone(page);
});

async function withAgent(
  page: Page,
  title: string,
  run: (agent: MockAgentWorkspace) => Promise<void>,
): Promise<void> {
  const agent = await seedMockAgentWorkspace({ repoPrefix: "dictation-recordings-", title });
  try {
    await openAgentRoute(page, agent);
    await expect(visibleComposerLocator(page)).toBeVisible({ timeout: 30_000 });
    await run(agent);
  } finally {
    await agent.cleanup();
  }
}

async function withAgentTabs(
  page: Page,
  titles: readonly string[],
  run: (agents: ArchiveTabAgent[]) => Promise<void>,
): Promise<void> {
  const workspace = await seedWorkspace({ repoPrefix: "dictation-tabs-" });
  try {
    const agents: ArchiveTabAgent[] = [];
    for (const title of titles) {
      agents.push(
        await createMockIdleAgent(workspace.client, {
          cwd: workspace.repoPath,
          workspaceId: workspace.workspaceId,
          title,
        }),
      );
    }
    await openWorkspaceWithAgents(page, agents);
    await run(agents);
  } finally {
    await workspace.cleanup();
  }
}

test("transcribes the whole recording after the connection drops in the middle", async ({
  page,
  speech,
}) => {
  const gate = await installDaemonWebSocketGate(page);
  await withAgent(page, "Dropped connection", async () => {
    await startRecording(page);
    const startedAt = Date.now();
    await recordUntil(page, 2);
    await gate.drop();
    await sayWord(page, "two");
    await recordUntil(page, 5);
    await sayWord(page, "three");
    await recordUntil(page, 7);
    const recordedMs = Date.now() - startedAt;
    await insertTranscription(page);

    speech.forgetHeard();
    gate.restore();

    // The daemon transcribes in parts, so a word can come more than once.
    await expectComposerText(visibleComposerLocator(page), /^one( one)*( two)+( three)+$/, {
      timeout: 45_000,
    });
    expect(speech.heardMs()).toBeGreaterThan(recordedMs - 500);
    await expect(unsentRecordings(page)).toHaveCount(0);
  });
});

test("offers a recording cancelled after its chat closed in another chat", async ({ page }) => {
  await withAgentTabs(page, ["Closed chat", "Open chat"], async ([closed, open]) => {
    await selectWorkspaceAgentTab(page, closed.id);
    await startRecording(page);
    await recordUntil(page, 2);
    await closeWorkspaceAgentTab(page, closed.id);
    await selectWorkspaceAgentTab(page, open.id);
    await expect(unsentRecordings(page)).toHaveCount(0);
    await cancelRecording(page);

    await expect(unsentRecordings(page)).toHaveCount(1);
    await expect(unsentRecordings(page)).toContainText("Unsent recording from another chat");
    await visibleComposerLocator(page).fill("Typed");
    await clickUnsentAction(page, "Transcribe");

    await expectComposerText(visibleComposerLocator(page), /^Typed one( one)*$/);
    await expect(unsentRecordings(page)).toHaveCount(0);
    await expect(page.getByTestId("user-message")).toHaveCount(0);
  });
});

test("keeps the recording when the app reloads", async ({ page }) => {
  await withAgent(page, "Reload", async () => {
    await startRecording(page);
    await recordUntil(page, 3);
    await page.reload();

    await expect(unsentRecordings(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(unsentRecordings(page)).not.toContainText("another chat");
    await clickUnsentAction(page, "Play");
    const row = unsentRecordings(page);
    await expect(row.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "Play", exact: true })).toBeVisible();

    await clickUnsentAction(page, "Transcribe");
    await expectComposerText(visibleComposerLocator(page), /^one( one)*$/);
    await expect(unsentRecordings(page)).toHaveCount(0);
  });
});

for (const card of [
  {
    name: "question",
    prompt: "Emit synthetic questions.",
    waitForCard: waitForQuestionPrompt,
  },
  {
    name: "permission",
    prompt: "Emit synthetic plan approval.",
    waitForCard: waitForPermissionPrompt,
  },
]) {
  test(`keeps recording when a ${card.name} card appears`, async ({ page, speech }) => {
    await withAgent(page, `Card: ${card.name}`, async (agent) => {
      await startRecording(page);
      const startedAt = Date.now();
      await recordUntil(page, 2);
      await agent.client.sendAgentMessage(agent.agentId, card.prompt);
      await card.waitForCard(page);
      await sayWord(page, "two");
      await recordUntil(page, (await readRecordedSeconds(page)) + 2);
      const recordedMs = Date.now() - startedAt;
      await insertTranscription(page);

      await expectComposerText(visibleComposerLocator(page), /^one( one)*( two)+$/);
      expect(speech.heardMs()).toBeGreaterThan(recordedMs - 500);
    });
  });
}

test("keeps a cancelled recording until the user deletes it", async ({ page }) => {
  await withAgent(page, "Cancel and delete", async () => {
    for (let recorded = 0; recorded < 2; recorded += 1) {
      await startRecording(page);
      await recordUntil(page, 2);
      await cancelRecording(page);
    }
    await page.getByRole("button", { name: "Show all (2)", exact: true }).click();
    await expect(unsentRecordings(page)).toHaveCount(2);

    page.once("dialog", (dialog) => dialog.dismiss());
    await clickUnsentAction(page, "Delete");
    await expect(unsentRecordings(page)).toHaveCount(2);

    page.once("dialog", (dialog) => dialog.accept());
    await clickUnsentAction(page, "Delete");
    await expect(unsentRecordings(page)).toHaveCount(1);

    // The row that stays proves that the list is loaded, so the deleted one is really gone.
    await page.reload();
    await expect(unsentRecordings(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  });
});

test("shows the words while the user still records", async ({ page }) => {
  await withAgent(page, "Live text", async () => {
    await startRecording(page);
    await expect(dictationLiveText(page)).toHaveText(/^one/);
    await sayWord(page, "two");
    await expect(dictationLiveText(page)).toHaveText(/ two$/);
    await expect(
      page.getByRole("button", { name: "Insert transcription", exact: true }),
    ).toBeVisible();

    await insertTranscription(page);
    await expectComposerText(visibleComposerLocator(page), /^one( one)*( two)+$/);
  });
});

test("sends by itself after the connection is back", async ({ page }) => {
  const gate = await installDaemonWebSocketGate(page);
  await withAgent(page, "Send offline", async () => {
    await startRecording(page);
    await recordUntil(page, 2);
    await gate.drop();
    await insertTranscriptionAndSend(page);
    gate.restore();

    const sent = page.getByTestId("user-message");
    await expect(sent).toContainText("one", { timeout: 45_000 });
    await expect(sent).toHaveCount(1);
    await expectComposerText(visibleComposerLocator(page), "");
    await expect(unsentRecordings(page)).toHaveCount(0);
  });
});

test("keeps the recording when its text arrives while a new chat is created", async ({
  page,
  speech,
}) => {
  const workspace = await seedWorkspace({ repoPrefix: "dictation-draft-" });
  try {
    await page.addInitScript(() => {
      localStorage.setItem(
        "@paseo:create-agent-preferences",
        JSON.stringify({
          provider: "mock",
          providerPreferences: { mock: { mode: "load-test", model: "e2e-fast-stream" } },
        }),
      );
    });
    const gate = await installDaemonWebSocketGate(page);
    await gotoWorkspace(page, workspace.workspaceId);
    await clickNewChat(page);
    await startRecording(page);
    await recordUntil(page, 2);
    await cancelRecording(page);
    await expect(unsentRecordings(page)).toHaveCount(1);

    speech.hold();
    await clickUnsentAction(page, "Transcribe");
    await expect(unsentRecordings(page)).toContainText("Transcribing...");
    gate.holdNextClientRequest("agent.create.request");
    await submitMessage(page, "Create the chat");
    await gate.waitForHeldClientRequest();
    speech.release();
    await expect(unsentRecordings(page).getByRole("alert")).toHaveText(
      "The message box was locked, so the text was not inserted. Try again.",
    );

    gate.releaseHeldClientRequest();
    await expect(page.getByTestId("user-message")).toContainText("Create the chat");
    await expect(unsentRecordings(page)).toHaveCount(1);
  } finally {
    await workspace.cleanup();
  }
});

test("keeps the recording when the host refuses it, and works the next time", async ({
  page,
  speech,
}) => {
  await withAgent(page, "Refused", async () => {
    await startRecording(page);
    await recordUntil(page, 2);
    await cancelRecording(page);
    speech.refuse();
    await clickUnsentAction(page, "Transcribe");
    await expect(unsentRecordings(page).getByRole("alert")).toHaveText(
      /^Could not transcribe the recording: ./,
    );
    await expect(unsentRecordings(page)).toHaveCount(1);
    await expectComposerText(visibleComposerLocator(page), "");

    speech.reset();
    await clickUnsentAction(page, "Transcribe");
    await expectComposerText(visibleComposerLocator(page), /^one( one)*$/);
    await expect(unsentRecordings(page)).toHaveCount(0);
  });
});
