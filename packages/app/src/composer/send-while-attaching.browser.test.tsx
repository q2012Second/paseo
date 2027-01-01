import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { PortalProvider } from "@gorhom/portal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import React from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent, type Locator } from "vitest/browser";
import { __setAttachmentStoreForTests } from "@/attachments/store";
import type { AttachmentStore, ComposerAttachment } from "@/attachments/types";
import { createIndexedDbAttachmentStore } from "@/attachments/web/indexeddb-attachment-store";
import { CommandCenterProvider } from "@/command-center/provider";
import { FileDropZone } from "@/components/file-drop/file-drop-zone";
import { RetainedPanel } from "@/components/retained-panel";
import { FloatingPanelPortalHost } from "@/components/ui/floating-panel-portal";
import { Composer } from "@/composer";
import { useAgentInputDraft } from "@/composer/draft/input-draft";
import type { MessagePayload } from "@/composer/types";
import { ToastProvider } from "@/contexts/toast-context";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { i18n } from "@/i18n/i18next";
import { KeyboardShiftProvider } from "@/keyboard/shift";
import { agent as agentFixture } from "@/plugins/client-state/fixtures";
import { ViewportProvider } from "@/shell-layout/viewport-provider";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { useDraftStore } from "@/stores/draft-store";
import { useSessionStore } from "@/stores/session-store";
import { createConnectedHostClient, createHostConnection } from "@/test/connected-host";
import { seedSessionHostClient, seedSessionHosts } from "@/test/seed-session";

vi.stubGlobal("React", React);

const SERVER_ID = "srv-send-while-attaching";
const FEATURES = { agentMessageQueue: true };
const PNG_BYTES = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);
// The composer's menus and lists open above it, so they need room there.
const ZONE_STYLE = { flex: 1, minHeight: 600, justifyContent: "flex-end" } as const;

interface Gate {
  opened: Promise<void>;
  open(): void;
  fail(error: Error): void;
}

function createGate(): Gate {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  // A test may fail a gate before anything waits at it.
  promise.catch(() => undefined);
  return { opened: promise, open: resolve, fail: reject };
}

/** One gate per file name, so a test decides when, and whether, each save or upload ends. */
class Gates {
  private readonly gates = new Map<string, Gate>();
  readonly started: string[] = [];

  of(fileName: string): Gate {
    const existing = this.gates.get(fileName);
    if (existing) return existing;
    const gate = createGate();
    this.gates.set(fileName, gate);
    return gate;
  }

  async pass(fileName: string): Promise<void> {
    this.started.push(fileName);
    await this.of(fileName).opened;
  }

  /** A save that never ends blocks every later save once a cleanup waits for it. */
  openAll(): void {
    for (const gate of this.gates.values()) gate.open();
  }
}

let saves: Gates;
let uploads: Gates;
let stoppedAgents: string[];
let clientMessages: { text: string; behavior: string | undefined; images: number }[];
let connection: ReturnType<typeof createHostConnection>;
let agentCount = 0;

function createHeldAttachmentStore(): AttachmentStore {
  const store = createIndexedDbAttachmentStore();
  return {
    ...store,
    async save(input) {
      await saves.pass(input.fileName ?? "");
      return store.save(input);
    },
  };
}

function createClient(): DaemonClient {
  const answers: Partial<DaemonClient> = {
    listCommands: async () => ({ requestId: "commands", agentId: "", error: null, commands: [] }),
    cancelAgent: async (agentId) => {
      stoppedAgents.push(agentId);
    },
    uploadFile: async (file) => {
      await uploads.pass(file.fileName);
      return {
        requestId: `upload:${file.fileName}`,
        error: null,
        file: {
          type: "uploaded_file",
          id: `upload-${file.fileName}`,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.bytes.byteLength,
          path: `/uploads/${file.fileName}`,
        },
      };
    },
    sendAgentMessage: async (_agentId, text, options) => {
      clientMessages.push({
        text,
        behavior: options?.activeTurnBehavior,
        images: options?.images?.length ?? 0,
      });
      return { disposition: "turn_started" };
    },
  };
  return createConnectedHostClient({
    serverId: SERVER_ID,
    features: FEATURES,
    connection,
    answers,
  });
}

async function connectHost(): Promise<void> {
  connection = createHostConnection();
  const client = createClient();
  await act(() => seedSessionHostClient(SERVER_ID, client));
  act(() => {
    useSessionStore.getState().initializeSession(SERVER_ID, client);
    useSessionStore.getState().updateSessionServerInfo(SERVER_ID, {
      serverId: SERVER_ID,
      hostname: "test-host",
      version: "0.23.2",
      features: FEATURES,
    });
  });
  // The restored directory replaces the agents, so a test adds its own after it.
  await expect
    .poll(() => useSessionStore.getState().sessions[SERVER_ID]?.hasRestoredCachedDirectory)
    .toBe(true);
}

/** Drafts outlive a test, so each test gets its own chats. */
function createAgent(options: { isRunning: boolean } = { isRunning: false }): string {
  agentCount += 1;
  const id = `agent-${agentCount}`;
  act(() => {
    useSessionStore.getState().setAgents(SERVER_ID, (agents) =>
      new Map(agents).set(id, {
        ...agentFixture,
        serverId: SERVER_ID,
        id,
        requiresAttention: false,
        attentionReason: null,
        status: options.isRunning ? "running" : "idle",
        turn: options.isRunning
          ? { phase: "open", turnId: null, startedAt: null, cancellationRequestId: null }
          : { phase: "idle", cancellationRequestId: null },
      }),
    );
  });
  return id;
}

function attachmentName(attachment: ComposerAttachment): string {
  if (attachment.kind === "image") return attachment.metadata.fileName ?? "";
  if (attachment.kind === "file") return attachment.attachment.fileName;
  return attachment.kind;
}

interface ChatProps extends Pick<
  React.ComponentProps<typeof Composer>,
  | "agentId"
  | "onSubmitMessage"
  | "onClientSlashCommand"
  | "submitBehavior"
  | "isSubmitBlocked"
  | "inputMode"
> {
  isPaneFocused?: boolean;
}

function Chat({ agentId, isPaneFocused = true, ...composerProps }: ChatProps) {
  const draft = useAgentInputDraft({
    draftKey: buildDraftStoreKey({ serverId: SERVER_ID, agentId }),
  });
  const dictationTarget = React.useMemo(
    () => ({ key: agentId, sendsTo: agentId, open: null }),
    [agentId],
  );
  return (
    <FileDropZone style={ZONE_STYLE}>
      <Composer
        {...composerProps}
        agentId={agentId}
        serverId={SERVER_ID}
        isPaneFocused={isPaneFocused}
        dictationTarget={dictationTarget}
        submitButtonTestID="send"
        textSource={draft.textSource}
        onChangeText={draft.editText}
        textReplacement={draft.textReplacement}
        attachments={draft.attachments}
        onChangeAttachments={draft.setAttachments}
        cwd="/workspace"
        getDraftRevision={draft.getRevision}
        clearDraft={draft.clear}
      />
    </FileDropZone>
  );
}

function OverlayProviders({ children }: { children: React.ReactNode }) {
  return (
    <PortalProvider>
      <CommandCenterProvider>
        <ToastProvider>{children}</ToastProvider>
      </CommandCenterProvider>
      <FloatingPanelPortalHost />
    </PortalProvider>
  );
}

function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <CoreRegistriesProvider>
          <ViewportProvider>
            <KeyboardShiftProvider>
              <OverlayProviders>{children}</OverlayProviders>
            </KeyboardShiftProvider>
          </ViewportProvider>
        </CoreRegistriesProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

interface SentMessage {
  text: string;
  attachments: string[];
}

function createOutbox(holdSubmit?: Gate) {
  const sent: SentMessage[] = [];
  return {
    sent,
    async submit(payload: MessagePayload): Promise<void> {
      sent.push({ text: payload.text, attachments: payload.attachments.map(attachmentName) });
      await holdSubmit?.opened;
    },
  };
}

function openChat({ holdSubmit, ...props }: ChatProps & { holdSubmit?: Gate }) {
  const outbox = createOutbox(holdSubmit);
  const chat = (changed: Partial<ChatProps>) => (
    <Providers>
      <Chat onSubmitMessage={outbox.submit} {...props} {...changed} />
    </Providers>
  );
  const view = render(chat({}));
  return {
    sent: outbox.sent,
    update: (changed: Partial<ChatProps>) => view.rerender(chat(changed)),
    switchTo: (agentId: string) => view.rerender(chat({ agentId })),
  };
}

type OtherComposer = "shown" | "hidden" | "closed";

/** Two composers of one agent, such as its tab and a plugin panel. The other one comes first. */
function openTwoComposers(agentId: string) {
  const other = createOutbox();
  const pressed = createOutbox();
  const screen = (state: OtherComposer) => (
    <Providers>
      {state === "closed" ? null : (
        <RetainedPanel active={state === "shown"}>
          <Chat agentId={agentId} onSubmitMessage={other.submit} />
        </RetainedPanel>
      )}
      <div data-testid="pressed-composer">
        <Chat agentId={agentId} onSubmitMessage={pressed.submit} />
      </div>
    </Providers>
  );
  const view = render(screen("shown"));
  return {
    other: other.sent,
    pressed: pressed.sent,
    otherBox: page.getByRole("textbox").first(),
    pressedBox: page.getByTestId("pressed-composer").getByRole("textbox"),
    setOther: (state: OtherComposer) => view.rerender(screen(state)),
  };
}

function setHostConnected(isConnected: boolean): void {
  act(() => (isConnected ? connection.reconnect() : connection.disconnect()));
}

const textbox = () => page.getByRole("textbox");
const shownText = () => textbox().element().textContent;
const sendButton = () => page.getByTestId("send");
const sendSpinner = () => sendButton().getByRole("progressbar");
const pendingAttachments = () => page.getByTestId("composer-pending-file-attachment");
const attachedImages = () => page.getByTestId("composer-image-attachment-pill");
const toastMessage = () => page.getByTestId("app-toast-message");

function pngFile(name: string): File {
  return new File([PNG_BYTES], name, { type: "image/png" });
}

function transferOf(files: File[]): DataTransfer {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  return transfer;
}

function pasteInto(box: Locator, ...files: File[]): void {
  act(() => {
    box.element().dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: transferOf(files),
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

function paste(...files: File[]): void {
  pasteInto(textbox(), ...files);
}

function dispatchDrag(eventName: "dragover" | "drop", files: File[]): DragEvent {
  const event = new DragEvent(eventName, {
    dataTransfer: transferOf(files),
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    textbox().element().dispatchEvent(event);
  });
  return event;
}

async function drop(...files: File[]): Promise<void> {
  // The drop zone looks for a desktop bridge before it listens to the page.
  await expect.poll(() => dispatchDrag("dragover", files).defaultPrevented).toBe(true);
  dispatchDrag("drop", files);
}

async function type(text: string): Promise<void> {
  await textbox().click();
  await userEvent.type(textbox(), text);
}

/** A headless browser cancels a file dialog at once, unless the test answers it. */
async function answerFileDialogs(enabled: boolean): Promise<void> {
  await cdp().send("Page.enable");
  await cdp().send("Page.setInterceptFileChooserDialog", { enabled });
}

beforeEach(async () => {
  saves = new Gates();
  uploads = new Gates();
  stoppedAgents = [];
  clientMessages = [];
  __setAttachmentStoreForTests(createHeldAttachmentStore());
  await connectHost();
});

afterEach(() => {
  saves.openAll();
  uploads.openAll();
  cleanup();
  act(() => {
    seedSessionHosts([]);
    useSessionStore.getState().clearSession(SERVER_ID);
  });
  __setAttachmentStoreForTests(null);
});

describe("sending while an attachment is not ready", () => {
  it("sends a pasted image with the text once the image is saved", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("look at this");

    paste(pngFile("shot.png"));
    await expect.poll(() => saves.started).toEqual(["shot.png"]);
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");
    expect(chat.sent).toEqual([]);
    await expect.element(sendSpinner()).toBeInTheDocument();
    await expect.poll(shownText).toBe("look at this");

    saves.of("shot.png").open();

    await expect
      .poll(() => chat.sent)
      .toEqual([{ text: "look at this", attachments: ["shot.png"] }]);
    await expect.poll(shownText).toBe("");
    await expect.element(attachedImages()).not.toBeInTheDocument();
    expect(chat.sent).toHaveLength(1);
  });

  it("sends a dropped image after a press on the button", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("dropped");

    await drop(pngFile("dropped.png"));
    await expect.poll(() => saves.started).toEqual(["dropped.png"]);
    await sendButton().click();
    expect(chat.sent).toEqual([]);

    saves.of("dropped.png").open();

    await expect.poll(() => chat.sent).toEqual([{ text: "dropped", attachments: ["dropped.png"] }]);
  });

  it("sends an image from the picker", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("picked");

    await answerFileDialogs(true);
    onTestFinished(() => answerFileDialogs(false));
    await page.getByTestId("message-input-attach-button").click();
    await page.getByTestId("message-input-attachment-menu-item-image").click();
    await userEvent.upload(page.getByTestId("file-input"), pngFile("picked.png"));
    await expect.poll(() => saves.started).toEqual(["picked.png"]);
    await sendButton().click();
    expect(chat.sent).toEqual([]);

    saves.of("picked.png").open();

    await expect.poll(() => chat.sent).toEqual([{ text: "picked", attachments: ["picked.png"] }]);
  });

  it("sends in the new-workspace composer, which keeps its text", async () => {
    const chat = openChat({ agentId: createAgent(), submitBehavior: "preserve-and-lock" });
    await type("start here");

    paste(pngFile("plan.png"));
    await userEvent.keyboard("{Enter}");
    saves.of("plan.png").open();

    await expect.poll(() => chat.sent).toEqual([{ text: "start here", attachments: ["plan.png"] }]);
  });

  it("names the image that fails, sends nothing and keeps the rest of the draft", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("two shots");

    paste(pngFile("good.png"), pngFile("broken.png"));
    await userEvent.keyboard("{Enter}");
    saves.of("good.png").open();
    await expect.poll(() => saves.started).toEqual(["good.png", "broken.png"]);
    saves.of("broken.png").fail(new Error("disk full"));

    await expect.element(toastMessage()).toHaveTextContent("Could not attach broken.png");
    await expect.element(attachedImages()).toHaveTextContent("good");
    await expect.element(pendingAttachments()).not.toBeInTheDocument();
    await expect.poll(shownText).toBe("two shots");
    expect(chat.sent).toEqual([]);

    // A later send takes what is left, which shows that the first press is gone.
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => chat.sent).toEqual([{ text: "two shots", attachments: ["good.png"] }]);
  });

  it("uploads the files that can be read when one of a drop cannot", async () => {
    const chat = openChat({ agentId: createAgent() });
    const unreadable = new File(["x"], "gone.txt", { type: "text/plain" });
    unreadable.arrayBuffer = async () => {
      throw new Error("The file is gone.");
    };

    await drop(unreadable, new File(["notes"], "notes.txt", { type: "text/plain" }));
    uploads.of("notes.txt").open();

    await expect.element(toastMessage()).toHaveTextContent("Could not attach gone.txt");
    await expect
      .element(page.getByTestId("composer-file-attachment-pill"))
      .toHaveTextContent("notes");
    expect(chat.sent).toEqual([]);
  });

  it("keeps the agent running when the button is pressed during an upload", async () => {
    const chat = openChat({ agentId: createAgent({ isRunning: true }) });
    await type("read these");

    paste(new File(["notes"], "notes.txt", { type: "text/plain" }));
    await expect.poll(() => uploads.started).toEqual(["notes.txt"]);
    await sendButton().click();
    await sendButton().click();
    expect(stoppedAgents).toEqual([]);
    expect(chat.sent).toEqual([]);

    uploads.of("notes.txt").open();

    await expect
      .poll(() => chat.sent)
      .toEqual([{ text: "read these", attachments: ["notes.txt"] }]);
    expect(stoppedAgents).toEqual([]);
  });

  it("offers Send, not Stop, for a file on its way to a running agent", async () => {
    const chat = openChat({ agentId: createAgent({ isRunning: true }) });

    paste(new File(["notes"], "notes.txt", { type: "text/plain" }));
    await expect.element(sendButton()).toBeInTheDocument();
    await sendButton().click();
    uploads.of("notes.txt").open();

    await expect.poll(() => chat.sent).toEqual([{ text: "", attachments: ["notes.txt"] }]);
    expect(stoppedAgents).toEqual([]);
  });

  it("queues behind the running turn when that is what was pressed", async () => {
    const agentId = createAgent({ isRunning: true });
    render(
      <Providers>
        <Chat agentId={agentId} />
      </Providers>,
    );
    await type("after this");

    paste(pngFile("next.png"));
    await expect.poll(() => saves.started).toEqual(["next.png"]);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(clientMessages).toEqual([]);

    saves.of("next.png").open();

    await expect
      .poll(() => clientMessages)
      .toEqual([{ text: "after this", behavior: "queue", images: 1 }]);
  });

  it("sends nothing after the text is edited", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("first");

    paste(pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");
    await userEvent.type(textbox(), " thought");
    saves.of("shot.png").open();

    await expect.element(attachedImages()).toBeInTheDocument();
    await expect.poll(shownText).toBe("first thought");
    expect(chat.sent).toEqual([]);

    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => chat.sent)
      .toEqual([{ text: "first thought", attachments: ["shot.png"] }]);
  });

  it("leaves the image in the chat it was pasted in and lets the next chat send", async () => {
    const first = createAgent();
    const second = createAgent();
    const chat = openChat({ agentId: first });
    await type("for the first");
    paste(pngFile("first.png"));
    await userEvent.keyboard("{Enter}");

    chat.switchTo(second);
    await expect.poll(shownText).toBe("");
    await expect.element(pendingAttachments()).not.toBeInTheDocument();
    await type("for the second");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => chat.sent).toEqual([{ text: "for the second", attachments: [] }]);

    saves.of("first.png").open();
    chat.switchTo(first);

    await expect.element(attachedImages()).toBeInTheDocument();
    await expect.poll(shownText).toBe("for the first");
    expect(chat.sent).toHaveLength(1);
  });

  it("sends nothing from a chat that is hidden before the image is saved", async () => {
    const agentId = createAgent();
    const outbox = createOutbox();
    const panel = (active: boolean) => (
      <Providers>
        <RetainedPanel active={active}>
          <Chat agentId={agentId} onSubmitMessage={outbox.submit} />
        </RetainedPanel>
      </Providers>
    );
    const view = render(panel(true));
    await type("not from the back");
    paste(pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");

    view.rerender(panel(false));
    saves.of("shot.png").open();
    view.rerender(panel(true));

    await expect.element(attachedImages()).toBeInTheDocument();
    await expect.poll(shownText).toBe("not from the back");
    expect(outbox.sent).toEqual([]);
  });

  it("starts no workspace after its screen is left before the image is saved", async () => {
    const agentId = createAgent();
    const outbox = createOutbox();
    const screen = (isPaneFocused: boolean) => (
      <Providers>
        <Chat
          agentId={agentId}
          onSubmitMessage={outbox.submit}
          submitBehavior="preserve-and-lock"
          isPaneFocused={isPaneFocused}
        />
      </Providers>
    );
    const view = render(screen(true));
    await type("not any more");
    paste(pngFile("plan.png"));
    await userEvent.keyboard("{Enter}");

    view.rerender(screen(false));
    saves.of("plan.png").open();
    await expect.element(attachedImages()).toBeInTheDocument();
    view.rerender(screen(true));

    await expect.element(sendSpinner()).not.toBeInTheDocument();
    await expect.poll(shownText).toBe("not any more");
    expect(outbox.sent).toEqual([]);
  });

  it("takes another paste and another drop while the first image is saved", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("all of them");

    paste(new File(["log"], "run.log", { type: "text/plain" }));
    await expect.poll(() => uploads.started).toEqual(["run.log"]);
    paste(pngFile("pasted.png"));
    await drop(pngFile("dropped.png"));
    await expect.poll(() => saves.started).toEqual(["pasted.png", "dropped.png"]);
    await userEvent.keyboard("{Enter}");
    saves.of("pasted.png").open();
    saves.of("dropped.png").open();
    await expect.element(attachedImages().nth(1)).toBeInTheDocument();
    expect(chat.sent).toEqual([]);

    uploads.of("run.log").open();

    await expect.poll(() => chat.sent).toHaveLength(1);
    expect(chat.sent[0].text).toBe("all of them");
    expect(chat.sent[0].attachments.toSorted()).toEqual(["dropped.png", "pasted.png", "run.log"]);
  });

  it("refuses a drop and stops the agent on a press while a message is being sent", async () => {
    const holdSubmit = createGate();
    const agentId = createAgent({ isRunning: true });
    const chat = openChat({ agentId, holdSubmit });
    await type("on its way");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => chat.sent).toEqual([{ text: "on its way", attachments: [] }]);

    await type("next");
    await drop(pngFile("refused.png"));
    paste(new File(["x"], "refused.txt", { type: "text/plain" }));
    await sendButton().click();
    expect(stoppedAgents).toEqual([agentId]);
    await expect.element(sendSpinner()).toBeInTheDocument();

    holdSubmit.open();
    await expect.element(sendSpinner()).not.toBeInTheDocument();
    await drop(pngFile("accepted.png"));

    // The accepted image starting alone shows that the refused files were never taken.
    await expect.poll(() => saves.started).toEqual(["accepted.png"]);
    expect(uploads.started).toEqual([]);
  });

  it("names a failed image at once and lets a later press send the rest", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("what is left");

    paste(pngFile("broken.png"), pngFile("slow.png"));
    await userEvent.keyboard("{Enter}");
    saves.of("broken.png").fail(new Error("disk full"));
    await expect.element(toastMessage()).toHaveTextContent("Could not attach broken.png");
    await expect.element(pendingAttachments()).toHaveTextContent("slow");
    await expect.element(sendSpinner()).not.toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    await expect.element(sendSpinner()).toBeInTheDocument();
    saves.of("slow.png").open();

    await expect
      .poll(() => chat.sent)
      .toEqual([{ text: "what is left", attachments: ["slow.png"] }]);
  });

  it("names every failed image of one drop in one toast", async () => {
    openChat({ agentId: createAgent() });
    const names = ["one.png", "two.png", "three.png", "four.png", "five.png"];

    await drop(...names.map(pngFile));
    for (const name of names) saves.of(name).fail(new Error("disk full"));

    await expect
      .element(toastMessage())
      .toHaveTextContent(`Could not attach ${names.join(", ")}: disk full`);
    expect(toastMessage().elements()).toHaveLength(1);
  });

  it("names the files of two pastes that fail together and sends nothing", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("read both");
    paste(new File(["a"], "first.txt", { type: "text/plain" }));
    paste(new File(["b"], "second.txt", { type: "text/plain" }));
    await expect.poll(() => uploads.started).toEqual(["first.txt", "second.txt"]);
    await userEvent.keyboard("{Enter}");

    uploads.of("first.txt").fail(new Error("Connection lost"));
    uploads.of("second.txt").fail(new Error("Connection lost"));

    await expect
      .element(toastMessage())
      .toHaveTextContent("Could not attach first.txt, second.txt: Connection lost");
    await expect.element(pendingAttachments()).not.toBeInTheDocument();
    await expect.poll(shownText).toBe("read both");
    expect(chat.sent).toEqual([]);
  });

  it("sends nothing after the text is replaced from outside the editor", async () => {
    const agentId = createAgent();
    const chat = openChat({ agentId });
    await textbox().click();
    paste(pngFile("shot.png"));
    await sendButton().click();
    await expect.element(sendSpinner()).toBeInTheDocument();

    act(() =>
      useDraftStore.getState().replaceDraftText({
        draftKey: buildDraftStoreKey({ serverId: SERVER_ID, agentId }),
        text: "restored words",
      }),
    );
    await expect.poll(shownText).toBe("restored words");
    saves.of("shot.png").open();

    await expect.element(attachedImages()).toBeInTheDocument();
    await expect.element(sendSpinner()).not.toBeInTheDocument();
    expect(chat.sent).toEqual([]);
  });

  it("keeps an image that is still saving while the host goes away and comes back", async () => {
    openChat({ agentId: createAgent() });
    await textbox().click();
    paste(pngFile("shot.png"));
    await expect.poll(() => saves.started).toEqual(["shot.png"]);

    setHostConnected(false);
    setHostConnected(true);
    saves.of("shot.png").open();

    await expect.element(attachedImages()).toBeInTheDocument();
  });

  it("attaches a screenshot and names a file that needs the host while the host is away", async () => {
    openChat({ agentId: createAgent() });
    await textbox().click();
    setHostConnected(false);

    paste(pngFile("away.png"));
    saves.of("away.png").open();
    await expect.element(attachedImages()).toHaveTextContent("away");

    paste(new File(["notes"], "notes.txt", { type: "text/plain" }));
    await expect.element(toastMessage()).toHaveTextContent("Host is disconnected");
  });

  it("keeps a send back while the composer refuses to submit", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("not yet");
    paste(pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");

    chat.update({ isSubmitBlocked: true });
    saves.of("shot.png").open();
    await expect.element(attachedImages()).toBeInTheDocument();
    expect(chat.sent).toEqual([]);

    chat.update({ isSubmitBlocked: false });
    await expect.poll(() => chat.sent).toEqual([{ text: "not yet", attachments: ["shot.png"] }]);
  });

  it("sends a terminal prompt without waiting for an image of the chat mode", async () => {
    const chat = openChat({ agentId: createAgent() });
    await textbox().click();
    paste(pngFile("shot.png"));
    await expect.poll(() => saves.started).toEqual(["shot.png"]);

    chat.update({ inputMode: "terminal" });
    await type("ls");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => chat.sent).toEqual([{ text: "ls", attachments: [] }]);
  });

  it("runs no picked command while a file is on its way", async () => {
    const commands: string[] = [];
    openChat({
      agentId: createAgent(),
      onClientSlashCommand: async (command) => {
        commands.push(command.name);
      },
    });
    await textbox().click();
    paste(new File(["notes"], "notes.txt", { type: "text/plain" }));
    await expect.poll(() => uploads.started).toEqual(["notes.txt"]);

    await type("/cle");
    await page.getByLabelText(/^\/clear,/).click();

    await expect.poll(shownText).toBe("/clear ");
    expect(commands).toEqual([]);
  });
});

describe("removing an attachment that is not ready", () => {
  const removeImage = () => page.getByRole("button", { name: "Remove image attachment" });

  it("takes the image and the waiting send away, and ignores the image when it is saved", async () => {
    const chat = openChat({ agentId: createAgent() });
    await type("without it");
    paste(pngFile("stuck.png"));
    await expect.poll(() => saves.started).toEqual(["stuck.png"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(sendSpinner()).toBeInTheDocument();

    await removeImage().click();
    await expect.element(pendingAttachments()).not.toBeInTheDocument();
    await expect.element(sendSpinner()).not.toBeInTheDocument();
    expect(chat.sent).toEqual([]);

    saves.of("stuck.png").open();
    paste(pngFile("next.png"));
    saves.of("next.png").open();
    await expect.element(attachedImages()).toHaveTextContent("next");
    await textbox().click();
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => chat.sent).toEqual([{ text: "without it", attachments: ["next.png"] }]);
  });

  it("names no failure of a removed image", async () => {
    openChat({ agentId: createAgent() });
    await textbox().click();
    paste(pngFile("removed.png"));
    await expect.poll(() => saves.started).toEqual(["removed.png"]);
    await removeImage().click();

    saves.of("removed.png").fail(new Error("disk full"));
    paste(pngFile("broken.png"));
    saves.of("broken.png").fail(new Error("disk full"));

    await expect
      .element(toastMessage())
      .toHaveTextContent(/^Could not attach broken\.png: disk full$/);
  });

  it("removes one of many from the full list, and the next one starts", async () => {
    openChat({ agentId: createAgent() });
    await textbox().click();
    const names = Array.from({ length: 8 }, (_, index) => `quarterly-report-${index}.txt`);
    paste(...names.map((name) => new File([name], name, { type: "text/plain" })));
    await expect.poll(() => uploads.started).toEqual([names[0]]);

    await page.getByTestId("attachment-summary").click();
    const list = page.getByTestId("attachment-list");
    await list.getByRole("button", { name: "Remove file attachment" }).first().click();

    await expect.element(list).not.toHaveTextContent(names[0]);
    await expect.element(list).toHaveTextContent(names[1]);
    await expect.poll(() => uploads.started).toEqual([names[0], names[1]]);
  });
});

describe("two composers of one agent", () => {
  it("sends from the composer that was pressed, with its own text", async () => {
    const { other, pressed, otherBox, pressedBox } = openTwoComposers(createAgent());
    await otherBox.click();
    await userEvent.type(otherBox, "old words");
    await pressedBox.click();
    await userEvent.type(pressedBox, "the words I send");

    pasteInto(pressedBox, pngFile("shot.png"));
    await expect.poll(() => saves.started).toEqual(["shot.png"]);
    await userEvent.keyboard("{Enter}");
    saves.of("shot.png").open();

    await expect.poll(() => other.length + pressed.length).toBe(1);
    expect(pressed).toEqual([{ text: "the words I send", attachments: ["shot.png"] }]);
  });

  it("does not send from a hidden composer", async () => {
    const { other, pressed, otherBox, pressedBox, setOther } = openTwoComposers(createAgent());
    await otherBox.click();
    await userEvent.type(otherBox, "old words");
    setOther("hidden");
    await pressedBox.click();
    await userEvent.type(pressedBox, "the words I send");

    pasteInto(pressedBox, pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");
    saves.of("shot.png").open();

    await expect.poll(() => other.length + pressed.length).toBe(1);
    expect(pressed).toEqual([{ text: "the words I send", attachments: ["shot.png"] }]);
  });

  it("keeps the send when the other composer is edited and closed", async () => {
    const { other, pressed, otherBox, pressedBox, setOther } = openTwoComposers(createAgent());
    await pressedBox.click();
    await userEvent.type(pressedBox, "the words I send");
    pasteInto(pressedBox, pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");

    await otherBox.click();
    await userEvent.type(otherBox, "something else");
    setOther("closed");
    saves.of("shot.png").open();

    await expect
      .poll(() => pressed)
      .toEqual([{ text: "the words I send", attachments: ["shot.png"] }]);
    expect(other).toEqual([]);
  });

  it("lets a press in the other composer take over", async () => {
    const { other, pressed, otherBox, pressedBox } = openTwoComposers(createAgent());
    await pressedBox.click();
    await userEvent.type(pressedBox, "first press");
    pasteInto(pressedBox, pngFile("shot.png"));
    await userEvent.keyboard("{Enter}");

    await otherBox.click();
    await userEvent.type(otherBox, "second press");
    await userEvent.keyboard("{Enter}");
    saves.of("shot.png").open();

    await expect.poll(() => other).toEqual([{ text: "second press", attachments: ["shot.png"] }]);
    expect(pressed).toEqual([]);
  });
});
