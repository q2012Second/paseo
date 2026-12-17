import { useCallback } from "react";
import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { useWorkspaceRef } from "@/workspace/context";
import { copyFileContent } from "./copy-file-content";

/** Copies a workspace file's text to the clipboard, and toasts the result. */
export function useCopyFileContent(path: string): () => void {
  const { t } = useTranslation();
  const toast = useToast();
  const { serverId, workspaceId } = useWorkspaceRef();
  const client = useHostRuntimeClient(serverId);
  const workspaceRoot = useWorkspaceDirectory(serverId, workspaceId) ?? "";

  return useCallback(() => {
    void copyFileContent({
      client,
      target: resolveFilePreviewReadTarget({ path, workspaceRoot }),
      writeText: Clipboard.setStringAsync,
    }).then((result) => {
      if (result === "copied") toast.copied(t("workspace.sheet.contentCopiedLabel"));
      else toast.error(t("workspace.tabs.toasts.copyFailed"));
      return result;
    });
  }, [client, path, t, toast, workspaceRoot]);
}
