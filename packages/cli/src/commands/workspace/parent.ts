import type { Command } from "commander";
import type {
  CommandError,
  CommandOptions,
  OutputSchema,
  SingleResult,
} from "../../output/index.js";
import { buildDaemonConnectionCommandError, connectToDaemon } from "../../utils/client.js";

interface WorkspaceParentResult {
  workspaceId: string;
  parentWorkspaceId: string | null;
}

const workspaceParentSchema: OutputSchema<WorkspaceParentResult> = {
  idField: "workspaceId",
  columns: [
    { header: "WORKSPACE ID", field: "workspaceId", width: 20 },
    { header: "PARENT ID", field: "parentWorkspaceId", width: 20 },
  ],
};

export async function runParentCommand(
  workspaceId: string,
  parentId: string | undefined,
  options: CommandOptions,
  _command: Command,
): Promise<SingleResult<WorkspaceParentResult>> {
  const client = await connectToDaemon({ target: options.daemonTarget }).catch((error: unknown) => {
    throw buildDaemonConnectionCommandError({ target: options.daemonTarget, error });
  });

  try {
    // COMPAT(workspaceParent): added in v0.24.0, remove gate after 2027-06-24.
    if (!client.getLastServerInfoMessage()?.features?.workspaceParent) {
      throw {
        code: "DAEMON_UPDATE_REQUIRED",
        message: "Update the host to set a workspace's parent.",
      } satisfies CommandError;
    }

    // An empty id goes to the host, which refuses it: an unset shell variable must not clear.
    const { parentWorkspaceId } = await client.setWorkspaceParent(workspaceId, parentId ?? null);
    return {
      type: "single",
      data: { workspaceId, parentWorkspaceId },
      schema: workspaceParentSchema,
    };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw { code: "WORKSPACE_PARENT_FAILED", message } satisfies CommandError;
  } finally {
    await client.close().catch(() => undefined);
  }
}
