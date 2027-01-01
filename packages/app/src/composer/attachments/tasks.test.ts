import { describe, expect, it } from "vitest";
import type { SelectedFile } from "@/attachments/selected-file";
import type { ImageUploadClient } from "@/attachments/service";
import type { UserComposerAttachment } from "@/attachments/types";
import { RELAY_UPLOAD_MAX_BYTES } from "@/attachments/upload-limit";
import { i18n } from "@/i18n/i18next";
import { describeAttachmentFailures } from "./failures";
import { createPendingAttachments, type AttachmentFailure } from "./pending";
import { clipboardImageTask, fileTask } from "./tasks";

const VIDEO_REFUSED =
  "video.bin is over the 50MB relay upload limit. Use a direct or Tailscale connection for larger uploads.";

function selectedFile(fileName: string, readBytes: SelectedFile["readBytes"]): SelectedFile {
  return { fileName, mimeType: "application/octet-stream", readBytes };
}

const readable = (fileName: string) => selectedFile(fileName, async () => new Uint8Array([1]));
const unreadable = (fileName: string) =>
  selectedFile(fileName, async () => {
    throw new Error("The file is gone.");
  });
const oversized = (fileName: string) =>
  selectedFile(fileName, async () => new Uint8Array(RELAY_UPLOAD_MAX_BYTES + 1));

function createUploadClient() {
  const events: string[] = [];
  const client: ImageUploadClient = {
    isRelayed: true,
    uploadFile: async (file) => {
      events.push(`start ${file.fileName}`);
      await Promise.resolve();
      events.push(`end ${file.fileName}`);
      return {
        requestId: file.fileName,
        error: null,
        file: {
          type: "uploaded_file",
          id: file.fileName,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.bytes.byteLength,
          path: `/uploads/${file.fileName}`,
        },
      };
    },
  };
  return { client, events };
}

async function attachFiles(client: ImageUploadClient | null, files: readonly SelectedFile[]) {
  const attached: string[] = [];
  let failures: readonly AttachmentFailure[] = [];
  await createPendingAttachments().attach({
    draftKey: "agent-1",
    tasks: files.map((file) => fileTask({ client, file })),
    add: (attachment: UserComposerAttachment) => {
      attached.push(attachment.kind === "file" ? attachment.attachment.fileName : attachment.kind);
    },
    onFailure: (all) => {
      failures = all;
    },
  });
  return { attached, failures };
}

describe("the paste-image button", () => {
  const draftKey = "agent-1";
  const composer = { draftKey, composerId: "composer-1" };

  it("holds a send from the press on, while the phone still reads the clipboard", async () => {
    const pending = createPendingAttachments();
    let failures: readonly AttachmentFailure[] = [];
    const clipboard = Promise.withResolvers<boolean>();
    const done = pending.attach({
      draftKey,
      tasks: [
        clipboardImageTask({
          hasImageAsync: () => clipboard.promise,
          getImageAsync: async () => null,
        }),
      ],
      add: () => undefined,
      onFailure: (all) => {
        failures = all;
      },
    });

    expect(pending.read(draftKey).entries.map((entry) => entry.fileName)).toEqual([
      "clipboard.png",
    ]);
    expect(pending.holdSend({ ...composer, press: "default" })).toBe(true);

    clipboard.resolve(false);
    await done;

    expect(pending.takeSend(composer)).toBeNull();
    expect(describeAttachmentFailures(failures, i18n.t)).toBe(
      "No image in the current clipboard. Try pasting from your keyboard.",
    );
  });
});

describe("attaching files", () => {
  it("refuses a file while the host is away", async () => {
    const { attached, failures } = await attachFiles(null, [readable("a.txt"), readable("b.txt")]);

    expect(attached).toEqual([]);
    expect(describeAttachmentFailures(failures, i18n.t)).toBe("Host is disconnected");
  });

  it("uploads one file after another", async () => {
    const { client, events } = createUploadClient();

    const { attached } = await attachFiles(client, [readable("a.txt"), readable("b.txt")]);

    expect(attached).toEqual(["a.txt", "b.txt"]);
    expect(events).toEqual(["start a.txt", "end a.txt", "start b.txt", "end b.txt"]);
  });

  it("uploads the files around one that cannot be read and names that one", async () => {
    const { client } = createUploadClient();

    const { attached, failures } = await attachFiles(client, [
      readable("a.txt"),
      unreadable("gone.txt"),
      readable("b.txt"),
    ]);

    expect(attached).toEqual(["a.txt", "b.txt"]);
    expect(describeAttachmentFailures(failures, i18n.t)).toBe(
      "Could not attach gone.txt: The file is gone.",
    );
  });

  it("never sends a file over the limit and says which one it is", async () => {
    const { client, events } = createUploadClient();

    const { failures } = await attachFiles(client, [oversized("video.bin")]);

    expect(events).toEqual([]);
    expect(describeAttachmentFailures(failures, i18n.t)).toBe(VIDEO_REFUSED);
  });

  it("names every file that failed in one text and gives a shared reason once", async () => {
    const { client } = createUploadClient();

    const { failures } = await attachFiles(client, [
      unreadable("one.txt"),
      oversized("video.bin"),
      unreadable("two.txt"),
    ]);

    expect(describeAttachmentFailures(failures, i18n.t)).toBe(
      `${VIDEO_REFUSED}\nCould not attach one.txt, two.txt: The file is gone.`,
    );
  });
});
