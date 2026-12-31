// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DaemonServerInfo, useSessionStore } from "@/stores/session-store";
import { useFileHandle } from "./hook";

const SERVER_ID = "file-handle-server";
const target = { cwd: "/repo", path: "book.xlsx" };
const OLDER_HOST = { workspaceFileEditing: true, fileByteWrites: true };
const HOST_WITH_LIMIT = { ...OLDER_HOST, maxEditableFileBytes: 8_388_608 };
const client = {
  async readFileConditional() {
    return {
      status: "modified",
      kind: "text",
      path: target.path,
      mime: "text/plain",
      size: 5,
      modifiedAt: "2026-12-31T00:00:00.000Z",
      bytes: new TextEncoder().encode("cells"),
    };
  },
} as unknown as DaemonClient;

vi.mock("@/runtime/host-runtime", () => ({ useHostRuntimeClient: () => client }));

beforeEach(() => {
  useSessionStore.getState().initializeSession(SERVER_ID, client);
});

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER_ID);
});

function reportFeatures(features: DaemonServerInfo["features"]) {
  act(() =>
    useSessionStore.getState().updateSessionServerInfo(SERVER_ID, {
      serverId: SERVER_ID,
      hostname: null,
      version: null,
      features,
    }),
  );
}

async function openFileTab() {
  const { result } = renderHook(() =>
    useFileHandle({
      serverId: SERVER_ID,
      target,
      absolutePath: "/repo/book.xlsx",
      observing: false,
    }),
  );
  await waitFor(() => expect(result.current).not.toBeNull());
  return result;
}

describe("useFileHandle", () => {
  it("gives the panel the write limit of the host", async () => {
    reportFeatures(HOST_WITH_LIMIT);

    const tab = await openFileTab();

    expect(tab.current?.file.maxWriteBytes).toBe(8_388_608);
  });

  it("leaves the write limit undefined on a host that does not report it", async () => {
    reportFeatures(OLDER_HOST);

    const tab = await openFileTab();

    expect(tab.current?.file.path).toBe("/repo/book.xlsx");
    expect(tab.current?.file.maxWriteBytes).toBeUndefined();
  });

  it("gives an open tab the write limit when the first server info arrives", async () => {
    const tab = await openFileTab();

    reportFeatures(HOST_WITH_LIMIT);

    expect(tab.current?.file.maxWriteBytes).toBe(8_388_608);
  });

  it("keeps the handle of an open tab when an updated host starts to report the limit", async () => {
    reportFeatures(OLDER_HOST);
    const tab = await openFileTab();
    const handle = tab.current;

    reportFeatures(HOST_WITH_LIMIT);

    expect(tab.current).toBe(handle);
    // A disposed handle rejects reads.
    await expect(handle?.file.readText()).resolves.toBe("cells");
    const laterTab = await openFileTab();
    expect(laterTab.current?.file.maxWriteBytes).toBe(8_388_608);
  });
});
