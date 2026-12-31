import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { AssistantFileLinkSource } from "@/assistant-file-links";
import { getFileNameFromPath } from "@/attachments/utils";
import { HighlightedLines } from "@/components/highlighted-content";
import { MaterialFileIcon } from "@/components/material-file-icon";
import { HoverCard, HoverCardContent, useHoverCardTrigger } from "@/components/ui/hover-card";
import { useLocalQuery } from "@/data/query";
import { useKeyedHighlightedLines, type KeyedLine } from "@/utils/highlight-cache";
import type { FileLinkPreview, FileLinkPreviewMessage } from "./file-link-preview-load";
import type { MarkdownLinkPreview } from "./link-preview-context";

const OPEN_DELAY_MS = 1000;
const CLOSE_DELAY_MS = 150;
const CARD_OFFSET = 6;
const HEADER_ICON_SIZE = 14;
// Moving back and forth over one link reuses the read; the card shows a snapshot, not a live file.
const PREVIEW_STALE_MS = 10_000;
const PREVIEW_TEXT_CACHE_MS = 30_000;

const MESSAGE_KEYS = {
  notFound: "panels.file.notFound",
  folder: "panels.file.noPreview",
  tooLarge: "panels.file.tooLargeToDisplay",
  binary: "panels.file.binaryPreviewUnavailable",
  failed: "panels.file.failedToLoadPreview",
} as const satisfies Record<FileLinkPreviewMessage, string>;
const READ_FAILED: FileLinkPreview = { kind: "message", path: null, reason: "failed" };

// Sized in CSS so a closed link needs no window-size subscription.
const CARD_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: "1 1 auto",
  minHeight: 0,
  width: 720,
  maxWidth: "calc(100vw - 16px)",
};
// The card's own scroll must not reach the chat behind it.
const BODY_STYLE: CSSProperties = {
  flex: "1 1 auto",
  minHeight: 0,
  overflow: "auto",
  overscrollBehavior: "contain",
  padding: 12,
};
const IMAGE_STYLE: CSSProperties = { display: "block", maxWidth: "100%" };

/**
 * A card with the file a link opens, shown while a mouse rests on the link. It reads the file only
 * once the card opens. On a touch screen the link renders alone.
 */
export function FileLinkHoverPreview({
  source,
  preview,
  children,
}: {
  source: AssistantFileLinkSource;
  preview: MarkdownLinkPreview;
  children: ReactNode;
}): ReactNode {
  return (
    <HoverCard
      openDelay={OPEN_DELAY_MS}
      closeDelay={CLOSE_DELAY_MS}
      openOnFocus={false}
      closeOnPress
    >
      <FileLinkPreviewTrigger>{children}</FileLinkPreviewTrigger>
      <HoverCardContent
        placement="bottom"
        alignment="start"
        offset={CARD_OFFSET}
        testID="file-link-preview"
        style={styles.card}
      >
        <FileLinkPreviewCard source={source} preview={preview} />
      </HoverCardContent>
    </HoverCard>
  );
}

function fileLinkPreviewQueryKey(source: AssistantFileLinkSource, preview: MarkdownLinkPreview) {
  return [
    "fileLinkPreview",
    preview.serverId ?? null,
    preview.workspaceRoot ?? null,
    preview.relativePathBase ?? null,
    source.href,
    source.text ?? null,
    source.sourceType ?? null,
    source.file ?? null,
  ] as const;
}

// A View renders a div, which is invalid inside the prose paragraph that holds the link.
function FileLinkPreviewTrigger({ children }: { children: ReactNode }): ReactNode {
  const trigger = useHoverCardTrigger();
  if (!trigger) return children;
  return (
    <span
      ref={trigger.ref}
      onPointerEnter={trigger.onPointerEnter}
      onPointerLeave={trigger.onPointerLeave}
      onPointerDown={trigger.onPointerDown}
    >
      {children}
    </span>
  );
}

// Mounts only while the card is open, so the file is read then and never for a closed link.
function FileLinkPreviewCard({
  source,
  preview: linkPreview,
}: {
  source: AssistantFileLinkSource;
  preview: MarkdownLinkPreview;
}): ReactNode {
  const { t } = useTranslation();
  const { data, isError } = useLocalQuery({
    queryKey: fileLinkPreviewQueryKey(source, linkPreview),
    queryFn: () => linkPreview.read(source),
    dataShape: "value",
    staleTimeMs: PREVIEW_STALE_MS,
    // Image bytes are large; the card keeps them only while it shows them. Known before the read,
    // since a query keeps the longest gcTime any observer gave it.
    gcTime: linkPreview.isImage(source) ? 0 : PREVIEW_TEXT_CACHE_MS,
    refetchOnMount: true,
    retry: false,
  });
  const preview = isError && !data ? READ_FAILED : data;

  let content: ReactNode;
  if (!preview) {
    content = (
      <div style={BODY_STYLE}>
        <Text style={styles.message}>{t("panels.file.loading")}</Text>
      </div>
    );
  } else {
    const name = preview.path ? (getFileNameFromPath(preview.path) ?? preview.path) : null;
    const lineCount =
      preview.kind === "text" ? t("panels.file.editor.lines", { count: preview.totalLines }) : null;
    content = (
      <>
        {name ? <FileLinkPreviewHeader name={name} lineCount={lineCount} /> : null}
        <FileLinkPreviewBody preview={preview} name={name} />
      </>
    );
  }
  return (
    <div role="dialog" aria-label={t("panels.file.editor.preview")} style={CARD_STYLE}>
      {content}
    </div>
  );
}

function FileLinkPreviewHeader({
  name,
  lineCount,
}: {
  name: string;
  lineCount: string | null;
}): ReactNode {
  return (
    <View style={styles.header}>
      <View style={styles.headerSide} />
      <View style={styles.headerTitle}>
        <MaterialFileIcon fileName={name} size={HEADER_ICON_SIZE} />
        <Text numberOfLines={1} style={styles.headerName}>
          {name}
        </Text>
      </View>
      <View style={styles.headerEnd}>
        {lineCount ? <Text style={styles.headerMeta}>{lineCount}</Text> : null}
      </View>
    </View>
  );
}

function FileLinkPreviewBody({
  preview,
  name,
}: {
  preview: FileLinkPreview;
  name: string | null;
}): ReactNode {
  const { t } = useTranslation();
  if (preview.kind === "message") {
    return (
      <div style={BODY_STYLE}>
        <Text style={styles.message}>{t(MESSAGE_KEYS[preview.reason])}</Text>
      </div>
    );
  }
  if (preview.kind === "image") {
    return (
      <div style={BODY_STYLE}>
        <PreviewImage bytes={preview.bytes} mime={preview.mime} name={name ?? preview.path} />
      </div>
    );
  }
  return <TextPreviewBody preview={preview} name={name} />;
}

function TextPreviewBody({
  preview,
  name,
}: {
  preview: Extract<FileLinkPreview, { kind: "text" }>;
  name: string | null;
}): ReactNode {
  const bodyRef = useRef<HTMLDivElement>(null);
  const code = useMemo(() => preview.lines.join("\n"), [preview.lines]);
  const plainLines = useMemo(() => plainKeyedLines(preview.lines), [preview.lines]);
  const keyedLines = useKeyedHighlightedLines(code, name) ?? plainLines;
  const { mark } = preview;

  // Centre the linked line in the body before the card paints.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const row = body?.querySelector<HTMLElement>("[data-marked-line]");
    if (!body || !row) return;
    const offset = row.getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTop += offset - (body.clientHeight - row.offsetHeight) / 2;
  }, [mark]);

  return (
    <div ref={bodyRef} style={BODY_STYLE}>
      <View style={styles.pathChip}>
        <Text numberOfLines={1} style={styles.pathText}>
          {preview.path}
        </Text>
      </View>
      <HighlightedLines
        lines={keyedLines}
        startLine={preview.firstLine}
        markedLines={mark ?? undefined}
      />
    </div>
  );
}

function plainKeyedLines(lines: string[]): KeyedLine[] {
  return lines.map((text, index) => ({
    key: `line-${index}`,
    tokens: text ? [{ key: `${index}-0`, token: { text, style: null } }] : [],
  }));
}

function PreviewImage({
  bytes,
  mime,
  name,
}: {
  bytes: Uint8Array;
  mime: string;
  name: string;
}): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const next = URL.createObjectURL(new Blob([buffer], { type: mime }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, mime]);
  return url ? <img src={url} alt={name} style={IMAGE_STYLE} /> : null;
}

const styles = StyleSheet.create((theme) => ({
  card: {
    maxHeight: 360,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  headerSide: {
    flex: 1,
    flexBasis: 0,
  },
  headerEnd: {
    flex: 1,
    flexBasis: 0,
    alignItems: "flex-end",
  },
  headerTitle: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    flexShrink: 1,
    minWidth: 0,
  },
  headerName: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  headerMeta: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  pathChip: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    marginBottom: theme.spacing[2],
    paddingHorizontal: theme.spacing[1.5],
    paddingVertical: theme.spacing[0.5],
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.surface2,
  },
  pathText: {
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
  },
  message: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
