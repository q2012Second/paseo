import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet } from "react-native-unistyles";
import { useShallow } from "zustand/shallow";
import { formatDictationDuration } from "@/components/dictation-accent";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { ScrollView } from "@/components/ui/scroll-view";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useVoiceAudioEngineOptional } from "@/contexts/voice-context";
import type { DaemonDictationClientSource } from "@/dictation";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import { resolveVoiceUnavailableMessage } from "@/utils/server-info-capabilities";
import { formatMessageTimestamp } from "@/utils/time";
import { dictationRecordings } from "./instance";
import { joinPcmSegments } from "./pcm";
import {
  DictationConnectionLostError,
  DictationEmptyTranscriptError,
  DictationRecordingIncompleteError,
  DictationRecordingInUseError,
  type UnsentRecording,
} from "./recordings";
import { isRecordingHomeOpen, selectUnsentRecordings } from "./visibility";

const LIST_MAX_HEIGHT = 240;
/** Leaves room for the conversation on a phone. */
const LIST_MAX_HEIGHT_COMPACT = 180;
/** One row and the toggle. */
const EXPANDED_MIN_HEIGHT = 74;
/** The same with a reason of two lines. */
const EXPANDED_MIN_HEIGHT_WITH_REASON = 118;

interface UnsentRecordingsProps {
  serverId: string;
  scopeId: string;
  client: DaemonDictationClientSource | null;
  isConnected: boolean;
  isReadOnly: boolean;
  isDraftLocked: boolean;
  /** Puts the text in the draft. Returns false when the draft cannot take it. */
  insertTranscript: (text: string) => boolean;
}

/**
 * The recordings that were never transcribed, above the message box. It subscribes on its own, so a
 * change does not render the composer again.
 */
export function UnsentRecordings(props: UnsentRecordingsProps): ReactElement | null {
  const { unsent } = useSyncExternalStore(
    dictationRecordings.subscribe,
    dictationRecordings.getSnapshot,
    dictationRecordings.getSnapshot,
  );
  // The stores that decide what is visible change often, so they are read only when needed.
  if (unsent.length === 0) return null;
  return <UnsentRecordingsList {...props} unsent={unsent} />;
}

function useVisibleRecordings({
  serverId,
  scopeId,
  unsent,
}: Pick<UnsentRecordingsProps, "serverId" | "scopeId"> & {
  unsent: readonly UnsentRecording[];
}): UnsentRecording[] {
  const layouts = useWorkspaceLayoutStore(
    useShallow((state) => ({
      layoutByWorkspace: state.layoutByWorkspace,
      sheetsByWorkspace: state.sheetsByWorkspace,
    })),
  );
  return useSessionStore(
    useShallow((state) =>
      selectUnsentRecordings({
        unsent,
        scope: { serverId, scopeId },
        isHomeOpen: (home) => isRecordingHomeOpen({ sessions: state.sessions, ...layouts }, home),
      }),
    ),
  );
}

/** Plays one recording at a time. It stops when its controls leave the screen. */
function useRecordingPlayback(onError: (id: string, error: unknown) => void) {
  const engine = useVoiceAudioEngineOptional();
  const isPanelActive = useRetainedPanelActive();
  const [playingId, setPlayingId] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setPlayingId(null);
  }, []);

  useEffect(() => {
    if (!isPanelActive) stop();
  }, [isPanelActive, stop]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function play(recording: UnsentRecording): Promise<void> {
    if (!engine) return;
    stop();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPlayingId(recording.id);
    try {
      const pcm = joinPcmSegments(await dictationRecordings.read(recording.id));
      await engine.play(
        { type: recording.format, size: pcm.byteLength, arrayBuffer: async () => pcm },
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted) onError(recording.id, error);
    } finally {
      if (controllerRef.current === controller) stop();
    }
  }

  return { canPlay: engine !== null, playingId, play, stop };
}

function resolveTranscribeErrorText(t: TFunction, error: unknown): string {
  if (error instanceof DictationRecordingInUseError) return t("message.dictation.unsent.inUse");
  if (error instanceof DictationRecordingIncompleteError) {
    return t("message.dictation.unsent.incomplete");
  }
  if (error instanceof DictationEmptyTranscriptError) {
    return t("message.dictation.unsent.noTranscript");
  }
  const message = error instanceof Error ? error.message : String(error);
  if (!message) return t("message.dictation.transcriptionFailed");
  return t("message.dictation.unsent.transcribeFailed", { error: message });
}

function resolveBlockedReason(input: {
  t: TFunction;
  isConnected: boolean;
  isReadOnly: boolean;
  isDraftLocked: boolean;
  hostReason: string | null;
}): string | null {
  const { t, isConnected, isReadOnly, isDraftLocked, hostReason } = input;
  if (isReadOnly) return t("message.dictation.unsent.readOnly");
  if (!isConnected) return t("message.dictation.unsent.offline");
  if (hostReason) return hostReason;
  if (isDraftLocked) return t("message.dictation.unsent.locked");
  return null;
}

function UnsentRecordingsList({
  serverId,
  scopeId,
  client,
  isConnected,
  isReadOnly,
  isDraftLocked,
  insertTranscript,
  unsent,
}: UnsentRecordingsProps & { unsent: readonly UnsentRecording[] }): ReactElement | null {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const recordings = useVisibleRecordings({ serverId, scopeId, unsent });
  const [isExpanded, setIsExpanded] = useState(false);
  const toggleExpanded = useCallback(() => setIsExpanded((current) => !current), []);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const setError = useCallback((id: string, text: string | null) => {
    setErrors(({ [id]: _previous, ...others }) => (text ? { ...others, [id]: text } : others));
  }, []);
  const hostReason = useSessionStore((state) =>
    resolveVoiceUnavailableMessage({
      serverInfo: state.sessions[serverId]?.serverInfo,
      mode: "dictation",
    }),
  );
  const blockedReason = resolveBlockedReason({
    t,
    isConnected: isConnected && client !== null,
    isReadOnly,
    isDraftLocked,
    hostReason,
  });

  const playback = useRecordingPlayback(
    useCallback(
      (id, error) => {
        console.error("[UnsentRecordings] Failed to play a recording", error);
        setError(id, t("message.dictation.unsent.playFailed"));
      },
      [setError, t],
    ),
  );

  const togglePlayback = useStableEvent((recording: UnsentRecording): void => {
    if (playback.playingId === recording.id) {
      playback.stop();
      return;
    }
    setError(recording.id, null);
    void playback.play(recording);
  });

  const transcribe = useStableEvent(async ({ id }: UnsentRecording): Promise<void> => {
    if (!client) return;
    setError(id, null);
    let isInserted = true;
    try {
      await dictationRecordings.transcribe({
        id,
        client,
        deliver: (text) => {
          isInserted = insertTranscript(text);
          return isInserted;
        },
      });
      if (!isInserted) setError(id, t("message.dictation.unsent.draftLocked"));
    } catch (error) {
      console.error("[UnsentRecordings] Failed to transcribe a recording", error);
      // The blocked reason says this while the host is offline. A stored text would stay after that.
      if (error instanceof DictationConnectionLostError) return;
      setError(id, resolveTranscribeErrorText(t, error));
    }
  });

  const confirmDelete = useStableEvent(async ({ id }: UnsentRecording): Promise<void> => {
    const confirmed = await confirmDialog({
      title: t("message.dictation.unsent.deleteTitle"),
      message: t("message.dictation.unsent.deleteMessage"),
      confirmLabel: t("message.dictation.unsent.delete"),
      cancelLabel: t("common.actions.cancel"),
      destructive: true,
    });
    if (!confirmed) return;
    setError(id, null);
    if (playback.playingId === id) playback.stop();
    try {
      await dictationRecordings.remove(id);
    } catch (error) {
      console.error("[UnsentRecordings] Failed to delete a recording", error);
      const key = error instanceof DictationRecordingInUseError ? "inUse" : "deleteFailed";
      setError(id, t(`message.dictation.unsent.${key}`));
    }
  });

  const [newest, ...older] = recordings;
  if (!newest) return null;
  const showsList = isExpanded && older.length > 0;

  function renderRow(recording: UnsentRecording): ReactElement {
    const isOwn = recording.serverId === serverId && recording.scopeId === scopeId;
    return (
      <UnsentRecordingRow
        key={recording.id}
        recording={recording}
        title={t(`message.dictation.unsent.${isOwn ? "title" : "titleOtherChat"}`)}
        errorText={errors[recording.id] ?? null}
        canPlay={playback.canPlay}
        isPlaying={playback.playingId === recording.id}
        canTranscribe={blockedReason === null}
        onTogglePlayback={togglePlayback}
        onTranscribe={transcribe}
        onDelete={confirmDelete}
      />
    );
  }

  return (
    <View
      style={[
        styles.container,
        showsList && styles.containerExpanded,
        showsList && blockedReason !== null && styles.containerExpandedWithReason,
      ]}
      testID="unsent-recordings"
    >
      {showsList ? (
        // The frame sizes the list: a style on this ScrollView is dropped on web.
        <View style={[styles.listFrame, isCompact && styles.listFrameCompact]}>
          <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
            <View style={styles.list}>{recordings.map(renderRow)}</View>
          </ScrollView>
        </View>
      ) : (
        renderRow(newest)
      )}
      {blockedReason ? (
        <Text style={styles.reason} testID="unsent-recordings-blocked">
          {blockedReason}
        </Text>
      ) : null}
      {older.length > 0 ? (
        <Button variant="ghost" size="sm" onPress={toggleExpanded} style={styles.toggle}>
          {isExpanded
            ? t("message.dictation.unsent.showLess")
            : t("message.dictation.unsent.showAll", { count: recordings.length })}
        </Button>
      ) : null}
    </View>
  );
}

interface UnsentRecordingRowProps {
  recording: UnsentRecording;
  title: string;
  errorText: string | null;
  canPlay: boolean;
  isPlaying: boolean;
  canTranscribe: boolean;
  onTogglePlayback: (recording: UnsentRecording) => void;
  onTranscribe: (recording: UnsentRecording) => Promise<void>;
  onDelete: (recording: UnsentRecording) => Promise<void>;
}

function UnsentRecordingRow({
  recording,
  title,
  errorText,
  canPlay,
  isPlaying,
  canTranscribe,
  onTogglePlayback,
  onTranscribe,
  onDelete,
}: UnsentRecordingRowProps): ReactElement {
  const { t } = useTranslation();
  const duration = formatDictationDuration(Math.ceil(recording.durationMs / 1000));
  const recordedAt = formatMessageTimestamp(new Date(recording.createdAt));
  const handlePlayback = useCallback(
    () => onTogglePlayback(recording),
    [onTogglePlayback, recording],
  );
  const handleTranscribe = useCallback(
    () => void onTranscribe(recording),
    [onTranscribe, recording],
  );
  const handleDelete = useCallback(() => void onDelete(recording), [onDelete, recording]);

  return (
    <View testID="unsent-recording">
      <View style={styles.row}>
        <Text style={styles.label}>{`${title} · ${duration} · ${recordedAt}`}</Text>
        <View style={styles.actions}>
          {canPlay ? (
            <Button variant="ghost" size="sm" onPress={handlePlayback}>
              {isPlaying ? t("message.dictation.unsent.stop") : t("message.dictation.unsent.play")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            loading={recording.transcribing}
            disabled={!canTranscribe}
            onPress={handleTranscribe}
          >
            {recording.transcribing
              ? t("message.dictation.unsent.transcribing")
              : t("message.dictation.unsent.transcribe")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={recording.transcribing}
            onPress={handleDelete}
          >
            {t("message.dictation.unsent.delete")}
          </Button>
        </View>
      </View>
      {errorText ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {errorText}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    paddingLeft: theme.spacing[3],
    paddingRight: theme.spacing[1.5],
    paddingVertical: theme.spacing[1],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.md,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
  },
  // The composer's height is capped. The list gives up height before the message box does, but
  // never so much that the content goes under the message box.
  containerExpanded: {
    flexShrink: 1000,
    minHeight: EXPANDED_MIN_HEIGHT,
  },
  containerExpandedWithReason: {
    minHeight: EXPANDED_MIN_HEIGHT_WITH_REASON,
  },
  listFrame: {
    flexShrink: 1,
    minHeight: 0,
    maxHeight: LIST_MAX_HEIGHT,
  },
  listFrameCompact: {
    maxHeight: LIST_MAX_HEIGHT_COMPACT,
  },
  list: {
    gap: theme.spacing[1],
  },
  // The actions go below the text when both do not fit.
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: theme.spacing[2],
  },
  label: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 200,
    paddingVertical: theme.spacing[1],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    marginLeft: "auto",
  },
  reason: {
    paddingBottom: theme.spacing[1],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  error: {
    paddingBottom: theme.spacing[1],
    fontSize: theme.fontSize.sm,
    color: theme.colors.destructive,
  },
  toggle: {
    alignSelf: "flex-end",
  },
}));
