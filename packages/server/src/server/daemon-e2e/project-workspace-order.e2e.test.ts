import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";

import { withTimeout } from "../../utils/promise-timeout.js";
import { DaemonClient, type DaemonEvent } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";

const cleanups: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

function createTempDirectory(prefix: string): string {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("a stored workspace order reaches the other connected clients", async () => {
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
  expect(writer.getLastServerInfoMessage()?.features?.projectWorkspaceOrder).toBe(true);

  const source = { kind: "directory" as const, path: projectRoot };
  const first = (await writer.createWorkspace({ source })).workspace!;
  const second = (await writer.createWorkspace({ source })).workspace!;
  expect(second.projectId).toBe(first.projectId);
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
