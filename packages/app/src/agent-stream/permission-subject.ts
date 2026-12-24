import type { AgentPermissionRequest, ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { permissionRequestTitle } from "@/agent-stream/permission-title";
import { hasMeaningfulToolCallDetail } from "@/utils/tool-call-detail-state";

export interface PermissionRequestSubject {
  /** What the request acts on, when the title does not already say it. */
  target?: string;
  body?: ToolCallDetail;
}

/**
 * A tool call body leaves out what it acts on, because the timeline row header names it. A
 * permission card has no such header, and its request has no result to draw yet.
 */
export function permissionRequestSubject(
  request: AgentPermissionRequest,
): PermissionRequestSubject {
  const detail: ToolCallDetail = request.detail ?? {
    type: "unknown",
    input: request.input ?? null,
    output: null,
  };
  const actedOn = nameActedOn(detail);
  const target = actedOn === permissionRequestTitle(request) ? undefined : actedOn;
  if (hasDrawableBody(detail)) {
    return { target, body: detail };
  }

  // Arguments that the detail dropped, such as the directory a search looks in.
  const allArguments = Object.entries(request.input ?? {});
  const otherArguments = allArguments.filter(([, value]) => value !== actedOn);
  // Several arguments with the target's value: nothing says which one the target is.
  const isAmbiguous = allArguments.length - otherArguments.length > 1;
  const argumentsDetail: ToolCallDetail = {
    type: "unknown",
    input: Object.fromEntries(isAmbiguous ? allArguments : otherArguments),
    output: null,
  };
  if (hasMeaningfulToolCallDetail(argumentsDetail)) {
    return { target, body: argumentsDetail };
  }
  const isNamed = Boolean(actedOn || request.description?.trim());
  return { target, body: isNamed ? undefined : detail };
}

function nameActedOn(detail: ToolCallDetail): string | undefined {
  const name = rawNameActedOn(detail);
  return name?.trim() ? name : undefined;
}

function rawNameActedOn(detail: ToolCallDetail): string | undefined {
  switch (detail.type) {
    case "read":
    case "write":
      return detail.filePath;
    case "edit":
      // filePath is only the first file; the diff names each one.
      return changesSeveralFiles(detail.unifiedDiff) ? undefined : detail.filePath;
    case "search":
      return detail.query;
    case "plain_text":
      return detail.label;
    case "sub_agent":
      return detail.description || detail.subAgentType;
    case "worktree_setup":
      return detail.worktreePath;
    case "shell":
    case "fetch":
    case "plan":
    case "unknown":
      return undefined;
  }
}

function changesSeveralFiles(unifiedDiff: string | undefined): boolean {
  return (unifiedDiff?.match(/^diff --git /gm)?.length ?? 0) > 1;
}

function hasDrawableBody(detail: ToolCallDetail): boolean {
  switch (detail.type) {
    case "read":
    case "write":
      return Boolean(detail.content);
    case "edit":
      return Boolean(detail.unifiedDiff || detail.oldString || detail.newString);
    case "search":
      // The query alone is the target, not a body.
      return hasMeaningfulToolCallDetail({ ...detail, query: "" });
    case "plain_text":
      return Boolean(detail.text);
    case "shell":
    case "fetch":
    case "unknown":
      return hasMeaningfulToolCallDetail(detail);
    case "plan":
    case "sub_agent":
    case "worktree_setup":
      return false;
  }
}
