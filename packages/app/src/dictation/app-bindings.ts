import { isChatDraftKey } from "@/stores/draft-keys";
import { useDraftStore } from "@/stores/draft-store";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { appendTranscript } from "@/utils/append-transcript";
import type { DaemonDictationClientSource } from "./daemon-transport-client";
import type { DictationRecordingScope } from "./recordings/types";
import { isRecordingHomeOpen } from "./recordings/visibility";

/** Follows the host's client from the store, so a dictation reconnects without its composer. */
export function subscribeHostClient(
  serverId: string,
  listener: (client: DaemonDictationClientSource | null) => void,
): () => void {
  const readClient = () => useSessionStore.getState().sessions[serverId]?.client ?? null;
  let client = readClient();
  listener(client);
  return useSessionStore.subscribe(() => {
    const next = readClient();
    if (next === client) {
      return;
    }
    client = next;
    listener(client);
  });
}

export function isDraftReachable(input: {
  draftKey: string;
  scope: DictationRecordingScope;
}): boolean {
  // The other drafts belong to screens that the user can always open again.
  if (!isChatDraftKey(input.draftKey)) return true;
  const { layoutByWorkspace, sheetsByWorkspace } = useWorkspaceLayoutStore.getState();
  const { sessions } = useSessionStore.getState();
  return isRecordingHomeOpen({ sessions, layoutByWorkspace, sheetsByWorkspace }, input.scope);
}

/** Adds a transcript to a draft whose composer is not there to take it. */
export function appendTranscriptToDraft(input: { draftKey: string; text: string }): void {
  useDraftStore.getState().updateDraftText({
    draftKey: input.draftKey,
    update: (current) => appendTranscript(current, input.text),
  });
}
