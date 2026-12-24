import { afterEach, expect, test } from "vitest";

import { createTempDirSync, removeTempDir } from "../../test-utils/temp-dir.js";
import { withTimeout } from "../../utils/promise-timeout.js";
import { DaemonClient, type DaemonEvent } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";

const cleanups: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

function createTempDirectory(prefix: string): string {
  // manual: the daemon must close before its home goes
  const directory = createTempDirSync(prefix, { cleanup: "manual" });
  cleanups.push(() => removeTempDir(directory));
  return directory;
}

async function createTwoClientsWithTwoWorkspaces() {
  const projectRoot = createTempDirectory("paseo-workspace-order-");
  const paseoHomeRoot = createTempDirectory("paseo-workspace-order-home-");
  const daemon = await createTestPaseoDaemon({ paseoHomeRoot, cleanup: false });
  cleanups.push(() => daemon.close());
  const connect = async () => {
    const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
    cleanups.push(() => client.close());
    await client.connect();
    return client;
  };
  const writer = await connect();
  const observer = await connect();

  const source = { kind: "directory" as const, path: projectRoot };
  const first = (await writer.createWorkspace({ source })).workspace!;
  const second = (await writer.createWorkspace({ source })).workspace!;
  expect(second.projectId).toBe(first.projectId);
  return { writer, observer, first, second };
}

test("a stored workspace order reaches the other connected clients", async () => {
  const { writer, observer, first, second } = await createTwoClientsWithTwoWorkspaces();
  expect(writer.getLastServerInfoMessage()?.features?.projectWorkspaceOrder).toBe(true);
  await observer.observeEvents(["project.update"]).ready;

  const order = [first.id, second.id];
  const observed = new Promise<Extract<DaemonEvent, { type: "project.update" }>["payload"]>(
    (resolve) => {
      cleanups.push(async () => unsubscribe());
      const unsubscribe = observer.on("project.update", (message) => {
        if (message.payload.kind === "upsert" && message.payload.project.workspaceOrder) {
          resolve(message.payload);
        }
      });
    },
  );
  expect(await writer.setProjectWorkspaceOrder(first.projectId, order)).toEqual(order);

  await expect(
    withTimeout({ promise: observed, timeoutMs: 10_000, label: "project.update with the order" }),
  ).resolves.toMatchObject({
    kind: "upsert",
    project: { projectId: first.projectId, workspaceOrder: order },
  });
}, 30_000);

test("a set and a cleared workspace parent reach the other connected clients", async () => {
  const { writer, observer, first, second } = await createTwoClientsWithTwoWorkspaces();
  expect(writer.getLastServerInfoMessage()?.features?.workspaceParent).toBe(true);
  await observer.fetchWorkspaces({ subscribe: {} });

  const observeParent = (parentWorkspaceId: string | undefined) =>
    withTimeout({
      promise: new Promise<void>((resolve) => {
        const unsubscribe = observer.on("workspace_update", ({ payload }) => {
          if (
            payload.kind === "upsert" &&
            payload.workspace.id === second.id &&
            payload.workspace.parentWorkspaceId === parentWorkspaceId
          ) {
            unsubscribe();
            resolve();
          }
        });
        cleanups.push(async () => unsubscribe());
      }),
      timeoutMs: 10_000,
      label: `workspace_update with parent ${parentWorkspaceId}`,
    });

  const set = observeParent(first.id);
  expect(await writer.setWorkspaceParent(second.id, first.id)).toEqual({
    parentWorkspaceId: first.id,
  });
  await set;
  expect((await observer.fetchWorkspace(second.id))?.parentWorkspaceId).toBe(first.id);

  const cleared = observeParent(undefined);
  expect(await writer.setWorkspaceParent(second.id, null)).toEqual({ parentWorkspaceId: null });
  await cleared;
  expect(await observer.fetchWorkspace(second.id)).not.toHaveProperty("parentWorkspaceId");
}, 30_000);
