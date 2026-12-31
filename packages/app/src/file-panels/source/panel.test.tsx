// @vitest-environment jsdom

import { EditorView } from "@codemirror/view";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { useMemo, type ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { createPaneFocusContextValue, PaneFocusProvider } from "@/panels/pane-context";
import { FileHandle, useFileHandleSnapshot } from "../file";
import { InMemoryFileSession } from "../file/testing";
import { TextFilePanel } from "./panel";
import { SOURCE_PRESENTATION_BUDGETS } from "./readonly/presentation";

const MIB = 1024 * 1024;
const overDisplayLimit = new Uint8Array(SOURCE_PRESENTATION_BUDGETS.web.plain + 1).fill(120);
const paneFocus = createPaneFocusContextValue({ isWorkspaceFocused: true, isPaneFocused: true });

function PanelOverHandle({ handle }: { handle: FileHandle }) {
  const ready = useFileHandleSnapshot(handle).status === "ready";
  // The compiled file tab keeps the panel's element, so a new file size does not render the panel.
  const panel = useMemo(() => {
    const props = {
      file: handle.file,
      params: { path: "notes.txt" },
      revision: 0,
      workspaceId: "workspace",
      host: { id: "host", label: "Host" },
      tab: { id: "tab", state: undefined, setModified() {}, setTitle() {}, setState() {} },
    } as unknown as ComponentProps<typeof TextFilePanel>;
    return <TextFilePanel {...props} />;
  }, [handle]);
  return ready ? panel : null;
}

async function openSource(content: string, maxWriteBytes?: number) {
  const session = new InMemoryFileSession(maxWriteBytes);
  session.put("notes.txt", content);
  const handle = new FileHandle(session, { cwd: "/repo", path: "notes.txt" }, "/repo/notes.txt");
  handle.setObserving(true);
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <PaneFocusProvider value={paneFocus}>
        <PanelOverHandle handle={handle} />
      </PaneFocusProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(container.querySelector(".cm-content")).not.toBeNull());
  const editor = () => EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  return {
    session,
    handle,
    container,
    tooLarge: () => container.querySelector('[data-testid="file-source-too-large"]'),
    editable: () => container.querySelector('.cm-content[contenteditable="true"]'),
    text: () => editor().state.doc.toString(),
    type: (text: string) => act(() => editor().dispatch({ changes: { from: 0, insert: text } })),
  };
}

describe("TextFilePanel", () => {
  it("opens a file over 1 MiB read-only", async () => {
    const { editable } = await openSource("x".repeat(MIB + 1), 2 * MIB);

    expect(editable()).toBeNull();
  });

  it("stays editable when a save grows the file over 1 MiB, within the host's write limit", async () => {
    const { session, handle, editable, type } = await openSource("first\n", 2 * MIB);

    type("x".repeat(MIB));
    await waitFor(() => expect(session.writes).toHaveLength(1), { timeout: 5000 });
    await waitFor(() => expect(handle.file.size).toBeGreaterThan(MIB));

    expect(editable()).not.toBeNull();
  });

  it.each([
    ["the host's write limit", 2 * MIB],
    ["1 MiB on a host that reports no limit", undefined],
  ])(
    "turns read-only when another program grows a clean file over %s, and editable again when it shrinks",
    async (_limit, maxWriteBytes) => {
      const { session, editable, text } = await openSource("first\n", maxWriteBytes);
      expect(editable()).not.toBeNull();

      const grown = "x".repeat((maxWriteBytes ?? MIB) + 1);
      act(() => session.put("notes.txt", grown));
      await waitFor(() => expect(editable()).toBeNull());
      await waitFor(() => expect(text() === grown).toBe(true));

      act(() => session.put("notes.txt", "small\n"));
      await waitFor(() => expect(text()).toBe("small\n"));
      expect(editable()).not.toBeNull();
    },
  );

  it("shows a file again when it shrinks under the display limit", async () => {
    const { session, tooLarge, editable, text } = await openSource("first\n", 2 * MIB);

    act(() => session.put("notes.txt", overDisplayLimit));
    await waitFor(() => expect(tooLarge()).not.toBeNull(), { timeout: 20_000 });

    const viewOnly = "x".repeat(2 * MIB + 1);
    act(() => session.put("notes.txt", viewOnly));
    await waitFor(() => expect(tooLarge()).toBeNull(), { timeout: 20_000 });
    await waitFor(() => expect(text() === viewOnly).toBe(true), { timeout: 20_000 });
    expect(editable()).toBeNull();
  }, 60_000);

  it("stops showing a view-only file when it grows over the display limit", async () => {
    const { session, tooLarge, editable } = await openSource("first\n", 2 * MIB);

    act(() => session.put("notes.txt", "x".repeat(2 * MIB + 1)));
    await waitFor(() => expect(editable()).toBeNull());
    expect(tooLarge()).toBeNull();

    act(() => session.put("notes.txt", overDisplayLimit));
    await waitFor(() => expect(tooLarge()).not.toBeNull(), { timeout: 20_000 });
  }, 60_000);

  it("follows the size of a file that opened view-only", async () => {
    const { session, tooLarge, editable } = await openSource("x".repeat(MIB + 1), 2 * MIB);

    act(() => session.put("notes.txt", overDisplayLimit));
    await waitFor(() => expect(tooLarge()).not.toBeNull(), { timeout: 20_000 });

    act(() => session.put("notes.txt", "small\n"));
    await waitFor(() => expect(editable()).not.toBeNull(), { timeout: 20_000 });
  }, 60_000);

  it.each([
    ["the host's write limit", 2 * MIB],
    ["the display limit", SOURCE_PRESENTATION_BUDGETS.web.plain],
  ])("keeps unsaved edits when another program grows the file over %s", async (_limit, bytes) => {
    const { session, container, editable, text, type } = await openSource("first\n", 2 * MIB);

    type("mine ");
    act(() => session.put("notes.txt", new Uint8Array(bytes + 1).fill(120)));
    await waitFor(() =>
      expect(container.querySelector('[data-testid="file-conflict-alert"]')).not.toBeNull(),
    );

    expect(text()).toBe("mine first\n");
    expect(editable()).not.toBeNull();
  });
});
