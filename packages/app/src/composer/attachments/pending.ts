import { createStore } from "zustand/vanilla";
import type { UserComposerAttachment } from "@/attachments/types";

export interface AttachmentTask {
  kind: "image" | "file";
  fileName: string;
  /** Saves or uploads the attachment. */
  attach(): Promise<UserComposerAttachment>;
}

export interface AttachmentFailure {
  fileName: string;
  error: unknown;
}

export interface PendingAttachment {
  id: number;
  kind: AttachmentTask["kind"];
  fileName: string;
  /** Takes it off the draft and drops the held send. What its task still gives is ignored. */
  remove(): void;
}

/** Which send the user asked for. Whether it sends or queues is decided when it goes out. */
export type SendPress = "default" | "alternate";

interface HeldSend {
  press: SendPress;
  /** Composers of one agent share a draft but not their text, so only the pressed one may send. */
  composerId: string;
}

export interface DraftPendingAttachments {
  entries: readonly PendingAttachment[];
  /** The send that goes out once `entries` is empty. */
  heldSend: HeldSend | null;
  /** Every failure since `entries` was last empty. */
  failures: readonly AttachmentFailure[];
}

export interface AttachInput {
  draftKey: string;
  tasks: readonly AttachmentTask[];
  /** Puts a finished attachment in the draft that `draftKey` names. */
  add(attachment: UserComposerAttachment): void;
  /** Gets all `failures` of the draft, the new one last. */
  onFailure(failures: readonly AttachmentFailure[]): void;
}

interface SendOwner {
  draftKey: string;
  composerId: string;
}

const NOTHING_PENDING: DraftPendingAttachments = { entries: [], heldSend: null, failures: [] };

/** The attachments each draft still waits for, and the send that waits with them. */
export function createPendingAttachments() {
  const store = createStore<ReadonlyMap<string, DraftPendingAttachments>>(() => new Map());
  let nextId = 0;

  function read(draftKey: string): DraftPendingAttachments {
    return store.getState().get(draftKey) ?? NOTHING_PENDING;
  }

  function write(draftKey: string, draft: DraftPendingAttachments): void {
    const drafts = new Map(store.getState());
    if (draft.entries.length === 0 && draft.heldSend === null) {
      drafts.delete(draftKey);
    } else {
      drafts.set(draftKey, draft);
    }
    store.setState(drafts, true);
  }

  function dropAnySend(draftKey: string): void {
    const draft = read(draftKey);
    if (draft.heldSend !== null) write(draftKey, { ...draft, heldSend: null });
  }

  function deleteEntry(draftKey: string, id: number): void {
    const draft = read(draftKey);
    const entries = draft.entries.filter((entry) => entry.id !== id);
    write(draftKey, { ...draft, entries, failures: entries.length > 0 ? draft.failures : [] });
  }

  function createEntry(draftKey: string, task: AttachmentTask) {
    const id = nextId++;
    let stopWaiting = () => {};
    const removed = new Promise<null>((resolve) => {
      stopWaiting = () => resolve(null);
    });
    const entry: PendingAttachment = {
      id,
      kind: task.kind,
      fileName: task.fileName,
      remove: () => {
        // Before the entry goes, or the send could leave without the removed attachment.
        dropAnySend(draftKey);
        deleteEntry(draftKey, id);
        stopWaiting();
      },
    };
    return { task, entry, removed };
  }

  return {
    read,
    subscribe: (listener: () => void) => store.subscribe(listener),

    dropSend({ draftKey, composerId }: SendOwner): void {
      if (read(draftKey).heldSend?.composerId === composerId) dropAnySend(draftKey);
    },

    /**
     * Runs the tasks. A failure is reported at once and drops the held send of any composer.
     * One at a time, so the draft keeps their order and a phone's socket drains between files.
     */
    async attach({ draftKey, tasks, add, onFailure }: AttachInput): Promise<void> {
      const batch = tasks.map((task) => createEntry(draftKey, task));
      const draft = read(draftKey);
      write(draftKey, {
        ...draft,
        entries: [...draft.entries, ...batch.map(({ entry }) => entry)],
      });

      for (const { task, entry, removed } of batch) {
        if (!read(draftKey).entries.includes(entry)) continue;
        try {
          const attachment = await Promise.race([task.attach(), removed]);
          if (attachment) add(attachment);
        } catch (error) {
          const current = read(draftKey);
          const failures = [...current.failures, { fileName: task.fileName, error }];
          // Before the entry goes, or the send could leave without the failed attachment.
          write(draftKey, { ...current, heldSend: null, failures });
          onFailure(failures);
        }
        deleteEntry(draftKey, entry.id);
      }
    },

    /**
     * Keeps a send until the draft is ready. False when nothing is pending: the caller sends now,
     * in place of one that was held.
     */
    holdSend({ draftKey, composerId, press }: SendOwner & { press: SendPress }): boolean {
      const draft = read(draftKey);
      if (draft.entries.length === 0) {
        dropAnySend(draftKey);
        return false;
      }
      if (draft.heldSend?.composerId !== composerId) {
        write(draftKey, { ...draft, heldSend: { press, composerId } });
      }
      return true;
    },

    /** Hands over the send this composer holds, once, when nothing is pending any more. */
    takeSend({ draftKey, composerId }: SendOwner): SendPress | null {
      const { entries, heldSend } = read(draftKey);
      if (entries.length > 0 || heldSend?.composerId !== composerId) return null;
      dropAnySend(draftKey);
      return heldSend.press;
    },
  };
}

export type PendingAttachments = ReturnType<typeof createPendingAttachments>;

/** Outlives the composer: an attachment can finish after its chat is closed. */
export const pendingAttachments = createPendingAttachments();
