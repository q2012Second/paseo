import React from "react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { __setAttachmentStoreForTests } from "@/attachments/store";
import { createIndexedDbAttachmentStore } from "@/attachments/web/indexeddb-attachment-store";
import { ComposerKeyboardScopeProvider } from "@/composer/keyboard-scope";
import type { ImageAttachment, TextReplacement } from "@/composer/types";
import { ToastProvider } from "@/contexts/toast-context";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { createConnectedHostClient, createHostConnection } from "@/test/connected-host";
import { MessageInput } from "./input";

// Desktop cases only: getIsElectron() latches true once window.paseoDesktop is seen.

vi.stubGlobal("React", React);

const PNG_BYTES = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);
const EMPTY_REPLACEMENT: TextReplacement = {
  kind: "initial",
  key: "initial:0",
  documentKey: "initial",
  text: "",
};
const DICTATION_TARGET = { key: "draft", sendsTo: "draft", open: null };
const EMPTY_ATTACHMENTS: [] = [];
const EMPTY_MENU_ITEMS: [] = [];
const getEmptyMenuItems = () => EMPTY_MENU_ITEMS;

const namesOnDisk = new Set<string>();

function diskFile(name: string, type: string, content: BlobPart = name): File {
  namesOnDisk.add(name);
  return new File([content], name, { type });
}

const pastedFiles: string[] = [];
const addedImages: string[] = [];

function recordPastedFiles(files: File[]) {
  pastedFiles.push(...files.map((file) => file.name));
}

function recordAddedImages(images: ImageAttachment[]) {
  addedImages.push(...images.map((image) => image.fileName ?? ""));
}

function ignoreSubmit() {}

interface HarnessProps {
  client: DaemonClient;
  isSubmitLoading: boolean;
  onDraft: (text: string) => void;
}

function Harness({ client, isSubmitLoading, onDraft }: HarnessProps) {
  const [value, setValue] = React.useState("");
  const handleChangeText = React.useCallback(
    (text: string) => {
      onDraft(text);
      setValue(text);
    },
    [onDraft],
  );
  return (
    <CoreRegistriesProvider>
      <ViewportProvider>
        <ToastProvider>
          <ComposerKeyboardScopeProvider isPaneFocused isActiveComposer isCommandCenterTarget>
            <MessageInput
              value={value}
              onChangeText={handleChangeText}
              onSubmit={ignoreSubmit}
              attachments={EMPTY_ATTACHMENTS}
              cwd="/workspace"
              getAttachmentMenuItems={getEmptyMenuItems}
              client={client}
              defaultSendBehavior="interrupt"
              sendShortcut="enter"
              dictationTarget={DICTATION_TARGET}
              muteAudioWhileDictating={false}
              textReplacement={EMPTY_REPLACEMENT}
              isSubmitLoading={isSubmitLoading}
              onPasteFiles={recordPastedFiles}
              onAddImages={recordAddedImages}
            />
          </ComposerKeyboardScopeProvider>
        </ToastProvider>
      </ViewportProvider>
    </CoreRegistriesProvider>
  );
}

interface ComposerOptions {
  isConnected?: boolean;
  isSubmitLoading?: boolean;
}

function renderComposer(options: ComposerOptions = {}) {
  const connection = createHostConnection();
  if (options.isConnected === false) connection.disconnect();
  const client = createConnectedHostClient({ serverId: "srv-paste", connection });
  let draft = "";
  const onDraft = (text: string) => {
    draft = text;
  };
  const view = render(
    <Harness
      client={client}
      isSubmitLoading={options.isSubmitLoading ?? false}
      onDraft={onDraft}
    />,
  );
  const textbox = page.getByRole("textbox", { name: "Message agent..." });
  const startUpload = () =>
    view.rerender(<Harness client={client} isSubmitLoading onDraft={onDraft} />);
  const finishUpload = () =>
    view.rerender(<Harness client={client} isSubmitLoading={false} onDraft={onDraft} />);
  const reconnect = () => {
    connection.reconnect();
    finishUpload();
  };

  return {
    textbox,
    draft: () => draft,
    pastedFiles,
    addedImages,
    startUpload,
    finishUpload,
    reconnect,
  };
}

/**
 * The paste a file manager's copy produces: the files, with their names as text. A page cannot put
 * files on a clipboard.
 */
function pasteCopiedFiles(textbox: Element, files: File[]): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", files.map((file) => file.name).join("\n"));
  for (const file of files) clipboardData.items.add(file);
  act(() => {
    textbox.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
}

/** The browser's own paste command, on the headless browser's clipboard. */
async function pasteFromClipboard(formats: Record<string, Blob>): Promise<void> {
  // Without the context id the grant goes to the default context, not the test page's.
  const { targetInfo } = await cdp().send("Target.getTargetInfo");
  await cdp().send("Browser.grantPermissions", {
    browserContextId: targetInfo.browserContextId,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
  await navigator.clipboard.write([new ClipboardItem(formats)]);
  await userEvent.paste();
}

function textBlob(type: string, text: string): Blob {
  return new Blob([text], { type });
}

describe("MessageInput paste in the desktop app", () => {
  beforeEach(() => {
    window.paseoDesktop = {
      platform: "darwin",
      webUtils: {
        getPathForFile: (file) => (namesOnDisk.has(file.name) ? `/files/${file.name}` : ""),
      },
    };
    __setAttachmentStoreForTests(createIndexedDbAttachmentStore());
  });

  afterEach(() => {
    cleanup();
    namesOnDisk.clear();
    pastedFiles.length = 0;
    addedImages.length = 0;
    __setAttachmentStoreForTests(null);
    delete window.paseoDesktop;
  });

  it("hands over a copied file and keeps its name out of the input", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [diskFile("notes.txt", "text/plain")]);

    expect(composer.draft()).toBe("");
    expect(composer.pastedFiles).toEqual(["notes.txt"]);
  });

  it("hands over several copied files in order", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [
      diskFile("notes.txt", "text/plain"),
      diskFile("звіт.csv", "text/csv"),
    ]);

    expect(composer.draft()).toBe("");
    expect(composer.pastedFiles).toEqual(["notes.txt", "звіт.csv"]);
  });

  it("attaches a copied image file and keeps its name out of the input", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [diskFile("photo.png", "image/png", PNG_BYTES)]);

    expect(composer.draft()).toBe("");
    await expect.poll(() => composer.addedImages).toEqual(["photo.png"]);
    expect(composer.pastedFiles).toEqual([]);
  });

  it("splits an image file and a text file copied together", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [
      diskFile("photo.png", "image/png", PNG_BYTES),
      diskFile("notes.txt", "text/plain"),
    ]);
    // The text file's upload locks the composer while the image is still being saved.
    composer.startUpload();

    expect(composer.draft()).toBe("");
    await expect.poll(() => composer.addedImages).toEqual(["photo.png"]);
    expect(composer.pastedFiles).toEqual(["notes.txt"]);
  });

  it("treats SVG files and files without an extension as generic files", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [
      diskFile("logo.svg", "image/svg+xml", "<svg />"),
      diskFile("Makefile", ""),
    ]);

    expect(composer.draft()).toBe("");
    expect(composer.pastedFiles).toEqual(["logo.svg", "Makefile"]);
    expect(composer.addedImages).toEqual([]);
  });

  it("hands over copied files while the host is away, as a drop does", async () => {
    const composer = renderComposer({ isConnected: false });
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [
      diskFile("photo.png", "image/png", PNG_BYTES),
      diskFile("notes.txt", "text/plain"),
    ]);

    expect(composer.draft()).toBe("");
    await expect.poll(() => composer.addedImages).toEqual(["photo.png"]);
    expect(composer.pastedFiles).toEqual(["notes.txt"]);
  });

  it("keeps a copied image when the host comes back while the image is still being saved", async () => {
    const composer = renderComposer({ isConnected: false });
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [diskFile("photo.png", "image/png", PNG_BYTES)]);
    composer.reconnect();

    await expect.poll(() => composer.addedImages).toEqual(["photo.png"]);
  });

  it("adds nothing and no text while an upload runs", async () => {
    const composer = renderComposer({ isSubmitLoading: true });
    await composer.textbox.click();

    pasteCopiedFiles(composer.textbox.element(), [
      diskFile("photo.png", "image/png", PNG_BYTES),
      diskFile("notes.txt", "text/plain"),
    ]);
    expect(composer.draft()).toBe("");

    // A later image arriving alone shows that the refused one was never queued.
    composer.finishUpload();
    pasteCopiedFiles(composer.textbox.element(), [diskFile("later.png", "image/png", PNG_BYTES)]);
    await expect.poll(() => composer.addedImages).toEqual(["later.png"]);
    expect(composer.pastedFiles).toEqual([]);
  });

  it("inserts plain text", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    await pasteFromClipboard({ "text/plain": textBlob("text/plain", "hello there") });

    await expect.poll(composer.draft).toBe("hello there");
    expect(composer.pastedFiles).toEqual([]);
    expect(composer.addedImages).toEqual([]);
  });

  it("keeps the text of copied document content and attaches its picture", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    await pasteFromClipboard({
      "text/plain": textBlob("text/plain", "A paragraph beside a picture."),
      "image/png": new Blob([PNG_BYTES], { type: "image/png" }),
    });

    await expect.poll(composer.draft).toBe("A paragraph beside a picture.");
    await expect.poll(() => composer.addedImages).toEqual(["image.png"]);
  });

  it("attaches a screenshot and leaves the input empty", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    await pasteFromClipboard({ "image/png": new Blob([PNG_BYTES], { type: "image/png" }) });

    await expect.poll(() => composer.addedImages).toEqual(["image.png"]);
    expect(composer.draft()).toBe("");
  });

  it("inserts a path copied as text", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    await pasteFromClipboard({ "text/plain": textBlob("text/plain", "/files/notes.txt") });

    await expect.poll(composer.draft).toBe("/files/notes.txt");
    expect(composer.pastedFiles).toEqual([]);
  });

  it("turns linked HTML into a Markdown link", async () => {
    const composer = renderComposer();
    await composer.textbox.click();

    await pasteFromClipboard({
      "text/plain": textBlob("text/plain", "the spec"),
      "text/html": textBlob("text/html", '<a href="https://example.com/spec">the spec</a>'),
    });

    await expect.poll(composer.draft).toBe("[the spec](https://example.com/spec)");
  });
});
