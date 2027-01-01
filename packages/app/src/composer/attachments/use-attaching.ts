import { useCallback, useEffect, useId, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { UserComposerAttachment } from "@/attachments/types";
import { useToast } from "@/contexts/toast-context";
import { useStableEvent } from "@/hooks/use-stable-event";
import { describeAttachmentFailures } from "./failures";
import {
  pendingAttachments,
  type AttachmentTask,
  type PendingAttachment,
  type SendPress,
} from "./pending";

interface UseAttachingInput {
  draftKey: string;
  /** Must keep writing to the draft it was made for after the composer shows another one. */
  onChangeAttachments: (
    updater: (current: UserComposerAttachment[]) => UserComposerAttachment[],
  ) => void;
}

export interface Attaching {
  entries: readonly PendingAttachment[];
  /** True only in the composer that was pressed. */
  isSendHeld: boolean;
  /** Attaches to the draft that is shown now, however long it takes. */
  attach: (tasks: readonly AttachmentTask[]) => void;
  /** Keeps a send for later. False when nothing is pending. */
  holdSend: (press: SendPress) => boolean;
  takeSend: () => SendPress | null;
  dropSend: () => void;
}

export function useAttaching({ draftKey, onChangeAttachments }: UseAttachingInput): Attaching {
  const { t } = useTranslation();
  const toast = useToast();
  const composerId = useId();
  const readDraft = useCallback(() => pendingAttachments.read(draftKey), [draftKey]);
  const { entries, heldSend } = useSyncExternalStore(
    pendingAttachments.subscribe,
    readDraft,
    readDraft,
  );
  const showFailures = useStableEvent(toast.error);

  const attach = useCallback(
    (tasks: readonly AttachmentTask[]) => {
      void pendingAttachments.attach({
        draftKey,
        tasks,
        add: (attachment) => onChangeAttachments((current) => [...current, attachment]),
        onFailure: (failures) => {
          console.error("[Composer] Failed to attach:", failures.at(-1));
          // A new toast replaces the last one, so its text names the earlier failures too.
          showFailures(describeAttachmentFailures(failures, t));
        },
      });
    },
    [draftKey, onChangeAttachments, showFailures, t],
  );
  const holdSend = useCallback(
    (press: SendPress) => pendingAttachments.holdSend({ draftKey, composerId, press }),
    [composerId, draftKey],
  );
  const takeSend = useCallback(
    () => pendingAttachments.takeSend({ draftKey, composerId }),
    [composerId, draftKey],
  );
  const dropSend = useCallback(
    () => pendingAttachments.dropSend({ draftKey, composerId }),
    [composerId, draftKey],
  );

  return {
    entries,
    isSendHeld: heldSend?.composerId === composerId,
    attach,
    holdSend,
    takeSend,
    dropSend,
  };
}

interface UseHeldSendInput {
  attaching: Attaching;
  /** False once the user has gone to another chat or screen. */
  isShown: boolean;
  canSend: boolean;
  send: (press: SendPress) => void;
}

/**
 * Lets a held send go when the draft is ready, and drops it when the user leaves the draft.
 * A layout change that mounts the composer again looks the same as leaving, so it drops it too.
 */
export function useHeldSend({ attaching, isShown, canSend, send }: UseHeldSendInput): void {
  const { dropSend, takeSend } = attaching;
  useEffect(() => {
    if (!isShown) return;
    return dropSend;
  }, [dropSend, isShown]);

  const isReady = attaching.isSendHeld && attaching.entries.length === 0 && canSend;
  useEffect(() => {
    if (!isReady) return;
    const press = takeSend();
    if (press) send(press);
  }, [isReady, send, takeSend]);
}
