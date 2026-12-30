import { expect, test, type Page } from "../../app/e2e/support/fixtures";
import { expectComposerText, visibleComposerLocator } from "../../app/e2e/support/helpers/composer";
import { installDaemonWebSocketGate } from "../../app/e2e/support/helpers/daemon-websocket-gate";
import { clickNewChat } from "../../app/e2e/support/helpers/launcher";
import { getServerId } from "../../app/e2e/support/helpers/server-id";
import type { WithWorkspace } from "../../app/e2e/support/helpers/with-workspace";
import { installDesktopRuntime } from "./support/runtime";

interface CopiedFile {
  name: string;
  size: number;
  /** Makes the read of the file fail with this message. */
  readError?: string;
}

async function openDesktopComposer(page: Page, withWorkspace: WithWorkspace): Promise<void> {
  await installDesktopRuntime(page, { serverId: getServerId() });
  const workspace = await withWorkspace({ prefix: "paste-files-" });
  await workspace.navigateTo();
  await clickNewChat(page);
  await expect(visibleComposerLocator(page)).toBeEditable();
}

/** The paste a file manager's copy produces: the files, with their names as text. */
async function pasteCopiedFiles(page: Page, files: CopiedFile[]): Promise<void> {
  await visibleComposerLocator(page).evaluate((input, copied) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", copied.map((file) => file.name).join("\n"));
    for (const { name, size, readError } of copied) {
      const file = new File([new Uint8Array(size)], name, { type: "text/plain" });
      if (readError) file.arrayBuffer = () => Promise.reject(new Error(readError));
      clipboardData.items.add(file);
    }
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, files);
}

async function expectAttachedFiles(page: Page, names: string[]): Promise<void> {
  const pills = page.getByTestId("composer-file-attachment-pill");
  await expect(pills).toHaveCount(names.length);
  await expect(pills).toContainText(names);
  await expectComposerText(page, "");
}

async function expectNothingAttached(page: Page, message: string): Promise<void> {
  await expect(page.getByTestId("app-toast-message")).toHaveText(message);
  await expect(page.getByTestId("composer-file-attachment-pill")).toHaveCount(0);
  await expectComposerText(page, "");
}

test.describe("Pasting copied files in the desktop app", () => {
  test("attaches a copied file and leaves the input empty", async ({ page, withWorkspace }) => {
    await openDesktopComposer(page, withWorkspace);

    await pasteCopiedFiles(page, [{ name: "notes.txt", size: 5 }]);

    await expectAttachedFiles(page, ["notes.txt"]);
  });

  test("attaches several copied files in order", async ({ page, withWorkspace }) => {
    await openDesktopComposer(page, withWorkspace);

    await pasteCopiedFiles(page, [
      { name: "notes.txt", size: 5 },
      { name: "звіт.csv", size: 7 },
    ]);

    await expectAttachedFiles(page, ["notes.txt", "звіт.csv"]);
  });

  test("shows the read error for a copied file that cannot be read", async ({
    page,
    withWorkspace,
  }) => {
    await openDesktopComposer(page, withWorkspace);
    const readError = "A requested file or directory could not be found.";

    await pasteCopiedFiles(page, [{ name: "notes.txt", size: 5, readError }]);

    await expectNothingAttached(page, readError);
  });

  test("refuses a copied file over the upload limit", async ({ page, withWorkspace }) => {
    await openDesktopComposer(page, withWorkspace);

    await pasteCopiedFiles(page, [{ name: "video.bin", size: 50 * 1024 * 1024 + 1 }]);

    await expectNothingAttached(page, "video.bin is too large (max 50MB)");
  });

  test("says the host is disconnected instead of pasting names", async ({
    page,
    withWorkspace,
  }) => {
    const gate = await installDaemonWebSocketGate(page);
    await openDesktopComposer(page, withWorkspace);
    await gate.drop();
    await gate.waitForBlockedConnection();

    await pasteCopiedFiles(page, [{ name: "notes.txt", size: 5 }]);

    await expectNothingAttached(page, "Host is disconnected");
  });
});
