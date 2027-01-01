import { describe, expect, it } from "vitest";
import type { UserComposerAttachment } from "@/attachments/types";
import {
  createPendingAttachments,
  type AttachmentFailure,
  type AttachmentTask,
  type PendingAttachments,
} from "./pending";

const DRAFT = "agent-1";
const OTHER_DRAFT = "agent-2";
const COMPOSER = { draftKey: DRAFT, composerId: "composer-1" };
/** A second composer of the same agent. */
const OTHER_COMPOSER = { draftKey: DRAFT, composerId: "composer-2" };

function image(fileName: string): UserComposerAttachment {
  return {
    kind: "image",
    metadata: {
      id: fileName,
      mimeType: "image/png",
      storageType: "web-indexeddb",
      storageKey: fileName,
      fileName,
      byteSize: 1,
      createdAt: 0,
    },
  };
}

function heldTask(fileName: string) {
  const { promise, resolve, reject } = Promise.withResolvers<UserComposerAttachment>();
  const started = Promise.withResolvers<void>();
  const task: AttachmentTask = {
    kind: "image",
    fileName,
    attach: () => {
      started.resolve();
      return promise;
    },
  };
  return {
    task,
    started: started.promise,
    finish: () => resolve(image(fileName)),
    fail: () => reject(new Error(`${fileName} failed`)),
  };
}

function startIn(pending: PendingAttachments, draftKey: string, tasks: AttachmentTask[]) {
  const added: string[] = [];
  const failureReports: (readonly AttachmentFailure[])[] = [];
  const done = pending.attach({
    draftKey,
    tasks,
    add: (attachment) => {
      added.push(attachment.kind === "image" ? (attachment.metadata.fileName ?? "") : "");
    },
    onFailure: (failures) => failureReports.push(failures),
  });
  return { added, failureReports, done };
}

function pendingNames(pending: PendingAttachments, draftKey: string): string[] {
  return pending.read(draftKey).entries.map((entry) => entry.fileName);
}

describe("pending attachments", () => {
  it("lists an attachment until it is in the draft", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    expect(pendingNames(pending, DRAFT)).toEqual(["shot.png"]);

    shot.finish();
    await batch.done;

    expect(batch.added).toEqual(["shot.png"]);
    expect(pendingNames(pending, DRAFT)).toEqual([]);
  });

  it("adds an attachment before it stops being pending, so a waiting send includes it", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const pendingWhenAdded: string[][] = [];
    const done = pending.attach({
      draftKey: DRAFT,
      tasks: [shot.task],
      add: () => pendingWhenAdded.push(pendingNames(pending, DRAFT)),
      onFailure: () => undefined,
    });

    shot.finish();
    await done;

    expect(pendingWhenAdded).toEqual([["shot.png"]]);
  });

  it("adds the attachments of one batch in the order they were given", async () => {
    const pending = createPendingAttachments();
    const first = heldTask("first.png");
    const second = heldTask("second.png");
    const batch = startIn(pending, DRAFT, [first.task, second.task]);

    second.finish();
    first.finish();
    await batch.done;

    expect(batch.added).toEqual(["first.png", "second.png"]);
  });

  it("reports a failure at once and still adds the rest of its batch", async () => {
    const pending = createPendingAttachments();
    const good = heldTask("good.png");
    const broken = heldTask("broken.png");
    const batch = startIn(pending, DRAFT, [broken.task, good.task]);

    broken.fail();
    await good.started;
    expect(batch.failureReports).toEqual([
      [{ fileName: "broken.png", error: new Error("broken.png failed") }],
    ]);
    expect(pendingNames(pending, DRAFT)).toEqual(["good.png"]);

    good.finish();
    await batch.done;
    expect(batch.added).toEqual(["good.png"]);
    expect(pendingNames(pending, DRAFT)).toEqual([]);
  });

  it("names an old failure again only while the draft still waits for something", async () => {
    const pending = createPendingAttachments();
    const [first, second, slow, later] = ["first", "second", "slow", "later"].map(heldTask);
    const failureOf = (fileName: string) => ({ fileName, error: new Error(`${fileName} failed`) });
    const firstBatch = startIn(pending, DRAFT, [first.task]);
    const secondBatch = startIn(pending, DRAFT, [second.task]);
    const slowBatch = startIn(pending, DRAFT, [slow.task]);

    first.fail();
    await firstBatch.done;
    second.fail();
    await secondBatch.done;
    expect(secondBatch.failureReports).toEqual([[failureOf("first"), failureOf("second")]]);

    // The held send keeps the draft in the store after its last attachment.
    pending.holdSend({ ...COMPOSER, press: "default" });
    slow.finish();
    await slowBatch.done;
    const laterBatch = startIn(pending, DRAFT, [later.task]);
    later.fail();
    await laterBatch.done;
    expect(laterBatch.failureReports).toEqual([[failureOf("later")]]);
  });

  it("holds a send only while something is pending", async () => {
    const pending = createPendingAttachments();
    expect(pending.holdSend({ ...COMPOSER, press: "default" })).toBe(false);

    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    expect(pending.holdSend({ ...COMPOSER, press: "default" })).toBe(true);
    expect(pending.takeSend(COMPOSER)).toBeNull();

    shot.finish();
    await batch.done;
    expect(pending.takeSend(COMPOSER)).toBe("default");
    expect(pending.takeSend(COMPOSER)).toBeNull();
  });

  it("sends once when the press comes again after the last attachment is ready", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });
    shot.finish();
    await batch.done;

    // This press goes out at once, so the held one must not follow it.
    expect(pending.holdSend({ ...COMPOSER, press: "default" })).toBe(false);
    expect(pending.takeSend(COMPOSER)).toBeNull();
  });

  it("keeps the first of two presses", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    pending.holdSend({ ...COMPOSER, press: "alternate" });
    expect(pending.holdSend({ ...COMPOSER, press: "default" })).toBe(true);

    shot.finish();
    await batch.done;

    expect(pending.takeSend(COMPOSER)).toBe("alternate");
  });

  it("waits for every batch before the send may go", async () => {
    const pending = createPendingAttachments();
    const first = heldTask("first.png");
    const second = heldTask("second.png");
    const firstBatch = startIn(pending, DRAFT, [first.task]);
    const secondBatch = startIn(pending, DRAFT, [second.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });

    first.finish();
    await firstBatch.done;
    expect(pending.takeSend(COMPOSER)).toBeNull();

    second.finish();
    await secondBatch.done;
    expect(pending.takeSend(COMPOSER)).toBe("default");
  });

  it("drops the send when an attachment fails, also while another is pending", async () => {
    const pending = createPendingAttachments();
    const lost = heldTask("lost.png");
    const slow = heldTask("slow.png");
    const lostBatch = startIn(pending, DRAFT, [lost.task]);
    const slowBatch = startIn(pending, DRAFT, [slow.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });

    lost.fail();
    await lostBatch.done;
    expect(pending.read(DRAFT).heldSend).toBeNull();

    slow.finish();
    await slowBatch.done;
    expect(pending.takeSend(COMPOSER)).toBeNull();
  });

  it("keeps a press that comes after a failure in the same batch", async () => {
    const pending = createPendingAttachments();
    const broken = heldTask("broken.png");
    const good = heldTask("good.png");
    const batch = startIn(pending, DRAFT, [broken.task, good.task]);
    broken.fail();
    await good.started;

    pending.holdSend({ ...COMPOSER, press: "default" });
    good.finish();
    await batch.done;

    expect(pending.takeSend(COMPOSER)).toBe("default");
  });

  it("never offers the send between a failure and the end of its batch", async () => {
    const pending = createPendingAttachments();
    const broken = heldTask("broken.png");
    const good = heldTask("good.png");
    const taken: (string | null)[] = [];
    const batch = startIn(pending, DRAFT, [broken.task, good.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });
    pending.subscribe(() => {
      if (pending.read(DRAFT).entries.length === 0) taken.push(pending.takeSend(COMPOSER));
    });

    broken.fail();
    good.finish();
    await batch.done;

    expect(taken).toEqual([null]);
  });

  it("drops a send on request and leaves the attachments pending", () => {
    const pending = createPendingAttachments();
    startIn(pending, DRAFT, [heldTask("shot.png").task]);
    pending.holdSend({ ...COMPOSER, press: "default" });

    pending.dropSend(COMPOSER);

    expect(pending.read(DRAFT).heldSend).toBeNull();
    expect(pendingNames(pending, DRAFT)).toEqual(["shot.png"]);
  });

  it("keeps each draft apart", () => {
    const pending = createPendingAttachments();
    startIn(pending, DRAFT, [heldTask("shot.png").task]);

    expect(pendingNames(pending, OTHER_DRAFT)).toEqual([]);
    expect(
      pending.holdSend({ draftKey: OTHER_DRAFT, composerId: "composer-1", press: "default" }),
    ).toBe(false);
  });

  it("gives the same snapshot until something changes", () => {
    const pending = createPendingAttachments();
    const changes: string[] = [];
    pending.subscribe(() => changes.push("change"));
    expect(pending.read(DRAFT)).toBe(pending.read(OTHER_DRAFT));

    startIn(pending, DRAFT, [heldTask("shot.png").task]);
    expect(pending.read(DRAFT)).toBe(pending.read(DRAFT));
    pending.dropSend(COMPOSER);

    expect(changes).toEqual(["change"]);
  });
});

describe("a send held by one of two composers", () => {
  it("is taken and dropped only by the composer that was pressed", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });

    pending.dropSend(OTHER_COMPOSER);
    shot.finish();
    await batch.done;

    expect(pending.takeSend(OTHER_COMPOSER)).toBeNull();
    expect(pending.takeSend(COMPOSER)).toBe("default");
  });

  it("goes to the composer that is pressed last", async () => {
    const pending = createPendingAttachments();
    const shot = heldTask("shot.png");
    const batch = startIn(pending, DRAFT, [shot.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });
    pending.holdSend({ ...OTHER_COMPOSER, press: "alternate" });

    shot.finish();
    await batch.done;

    expect(pending.takeSend(COMPOSER)).toBeNull();
    expect(pending.takeSend(OTHER_COMPOSER)).toBe("alternate");
  });
});

describe("removing a pending attachment", () => {
  it("drops the send and goes on with the next one, though the removed one never ends", async () => {
    const pending = createPendingAttachments();
    const stuck = heldTask("stuck.png");
    const next = heldTask("next.png");
    const batch = startIn(pending, DRAFT, [stuck.task, next.task]);
    pending.holdSend({ ...COMPOSER, press: "default" });

    pending.read(DRAFT).entries[0].remove();
    expect(pending.read(DRAFT).heldSend).toBeNull();
    expect(pendingNames(pending, DRAFT)).toEqual(["next.png"]);

    next.finish();
    await batch.done;
    expect(batch.added).toEqual(["next.png"]);
  });

  it("ignores what the removed one still gives", async () => {
    const pending = createPendingAttachments();
    const late = heldTask("late.png");
    const broken = heldTask("broken.png");
    const lateBatch = startIn(pending, DRAFT, [late.task]);
    const brokenBatch = startIn(pending, DRAFT, [broken.task]);
    for (const entry of pending.read(DRAFT).entries) entry.remove();

    late.finish();
    broken.fail();
    await Promise.all([lateBatch.done, brokenBatch.done]);

    expect(lateBatch.added).toEqual([]);
    expect(brokenBatch.failureReports).toEqual([]);
  });

  it("never starts one that is removed before its turn", async () => {
    const pending = createPendingAttachments();
    const first = heldTask("first.png");
    const started: string[] = [];
    const waiting: AttachmentTask = {
      kind: "file",
      fileName: "waiting.txt",
      attach: async () => {
        started.push("waiting.txt");
        return image("waiting.txt");
      },
    };
    const batch = startIn(pending, DRAFT, [first.task, waiting]);

    pending.read(DRAFT).entries[1].remove();
    first.finish();
    await batch.done;

    expect(started).toEqual([]);
    expect(batch.added).toEqual(["first.png"]);
  });
});
