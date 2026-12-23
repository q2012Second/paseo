import type { WorkspaceDescriptorPayload } from "@getpaseo/protocol/messages";
import { orderWorkspaceIds } from "@getpaseo/protocol/workspace-order";
import type { Command } from "commander";
import type { CommandError, CommandOptions, ListResult } from "../../output/index.js";
import { buildDaemonConnectionCommandError, connectToDaemon } from "../../utils/client.js";
import {
  toWorkspaceRow,
  workspaceWithBackgroundSchema,
  type WorkspaceRow,
} from "../workspace/shared.js";

type DaemonClient = Awaited<ReturnType<typeof connectToDaemon>>;

export async function runOrderCommand(
  projectId: string,
  workspaceIds: string[],
  options: CommandOptions,
  _command: Command,
): Promise<ListResult<WorkspaceRow>> {
  const client = await connectToDaemon({ target: options.daemonTarget }).catch((error: unknown) => {
    throw buildDaemonConnectionCommandError({ target: options.daemonTarget, error });
  });

  try {
    // COMPAT(projectWorkspaceOrder): added in v0.24.0, remove gate after 2027-06-23.
    if (!client.getLastServerInfoMessage()?.features?.projectWorkspaceOrder) {
      throw {
        code: "DAEMON_UPDATE_REQUIRED",
        message: "Update the host to order a project's workspaces.",
      } satisfies CommandError;
    }

    const { projects } = await client.listProjects();
    const project = projects.find((candidate) => candidate.projectId === projectId);
    if (!project) {
      throw {
        code: "PROJECT_NOT_FOUND",
        message: `Project not found: ${projectId}`,
      } satisfies CommandError;
    }

    const workspaces = await fetchProjectWorkspaces(client, projectId);
    const workspacesById = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
    const unknownIds = workspaceIds.filter((id) => !workspacesById.has(id));
    if (unknownIds.length > 0) {
      throw {
        code: "WORKSPACE_NOT_FOUND",
        message: `No active workspace in project ${projectId}: ${unknownIds.join(", ")}`,
      } satisfies CommandError;
    }

    const newestFirst = workspaces.toSorted(compareNewestFirst).map((workspace) => workspace.id);
    let storedOrder = project.workspaceOrder ?? [];
    if (workspaceIds.length > 0) {
      const stored = new Set(storedOrder);
      const unlistedIds = newestFirst.filter((id) => !stored.has(id));
      // The stored order also holds archived workspaces, which must keep their place.
      storedOrder = await client.setProjectWorkspaceOrder(projectId, [
        ...new Set([...workspaceIds, ...unlistedIds, ...storedOrder]),
      ]);
    }

    return {
      type: "list",
      data: orderWorkspaceIds({ newestFirst, storedOrder }).flatMap((id) => {
        const workspace = workspacesById.get(id);
        return workspace ? [toWorkspaceRow(workspace)] : [];
      }),
      schema: workspaceWithBackgroundSchema,
    };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw { code: "PROJECT_ORDER_FAILED", message } satisfies CommandError;
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function fetchProjectWorkspaces(
  client: DaemonClient,
  projectId: string,
): Promise<WorkspaceDescriptorPayload[]> {
  const workspaces: WorkspaceDescriptorPayload[] = [];
  let cursor: string | undefined;
  do {
    const payload = await client.fetchWorkspaces({
      filter: { projectId, includeBackground: true },
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    });
    workspaces.push(...payload.entries);
    cursor = payload.pageInfo.nextCursor ?? undefined;
  } while (cursor);
  return workspaces;
}

function compareNewestFirst(
  left: WorkspaceDescriptorPayload,
  right: WorkspaceDescriptorPayload,
): number {
  return createdTime(right) - createdTime(left) || left.id.localeCompare(right.id);
}

function createdTime(workspace: WorkspaceDescriptorPayload): number {
  return workspace.createdAt ? Date.parse(workspace.createdAt) : 0;
}
