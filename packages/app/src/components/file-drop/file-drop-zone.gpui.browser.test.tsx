import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import {
  createGpuiFileDropZone,
  FileDropZone,
  type GpuiDragEvent,
  type GpuiDropSurfaceComponent,
  type GpuiDropViewProps,
} from "./file-drop-zone.gpui";
import type { DroppedItem } from "./types";
import { useFileDrop } from "./use-file-drop";

function makeDropEvent(
  files: Array<{
    path: string;
    name?: string;
    size?: number;
    type?: string;
    isDirectory?: boolean;
  }>,
  extra?: { source?: number },
): GpuiDragEvent & { stopPropagation: ReturnType<typeof vi.fn> } {
  const stopPropagation = vi.fn();
  return {
    nativeEvent: {
      files: files.map((file) => ({
        path: file.path,
        name: file.name ?? file.path.split("/").at(-1) ?? file.path,
        size: file.size ?? 16,
        type: file.type ?? "",
        isDirectory: file.isDirectory ?? false,
      })),
      ...(extra?.source !== undefined ? { source: extra.source } : {}),
    },
    stopPropagation,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let latestDropProps: GpuiDropViewProps | null = null;

const CapturingGpuiDropSurface: GpuiDropSurfaceComponent = ({ style, dropProps, children }) => {
  latestDropProps = dropProps;
  return <View style={style}>{children}</View>;
};

const TestFileDropZone = createGpuiFileDropZone(CapturingGpuiDropSurface);

beforeEach(async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("en");
  latestDropProps = null;
  container = document.createElement("div");
  container.style.cssText = "width: 600px; height: 400px; position: relative;";
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
  latestDropProps = null;
  vi.unstubAllGlobals();
});

function dropTarget(): GpuiDropViewProps {
  if (!latestDropProps) {
    throw new Error("Expected TestFileDropZone to be mounted");
  }
  return latestDropProps;
}

function backdropOpacity(): number {
  const el = container?.querySelector('[data-testid="file-drop-backdrop"]');
  if (!el) {
    throw new Error("Expected file-drop-backdrop to be mounted");
  }
  return Number.parseFloat(getComputedStyle(el).opacity);
}

describe("FileDropZone (GPUI)", () => {
  it("mounts the hidden drop backdrop inside the production FileDropZone component", () => {
    act(() => {
      root?.render(
        <FileDropZone>
          <Text>Agent pane</Text>
        </FileDropZone>,
      );
    });

    expect(backdropOpacity()).toBe(0);
  });

  it("shows the drop backdrop on OS drag enter and hides it on drag leave and disable", async () => {
    function Harness({ zoneDisabled = false }: { zoneDisabled?: boolean }) {
      return (
        <TestFileDropZone disabled={zoneDisabled}>
          <DropSink />
        </TestFileDropZone>
      );
    }

    function DropSink() {
      useFileDrop({ onGenericFiles: () => {} });
      return <Text>Agent pane</Text>;
    }

    act(() => {
      root?.render(<Harness />);
    });

    expect(dropTarget().acceptsFiles).toBe(true);
    expect(backdropOpacity()).toBe(0);

    const enterEvent = makeDropEvent([{ path: "/Users/mo/Desktop/shot.png", type: "image/png" }]);
    act(() => {
      dropTarget().onDragEnter(enterEvent);
    });
    expect(enterEvent.stopPropagation).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(backdropOpacity()).toBeGreaterThan(0.9));

    const leaveEvent = makeDropEvent([{ path: "/Users/mo/Desktop/shot.png", type: "image/png" }]);
    act(() => {
      dropTarget().onDragLeave(leaveEvent);
    });
    expect(leaveEvent.stopPropagation).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(backdropOpacity()).toBeLessThan(0.05));

    // Re-enter, then disable the zone mid-drag: backdrop must clear and acceptsFiles becomes false.
    act(() => {
      dropTarget().onDragEnter(
        makeDropEvent([{ path: "/Users/mo/Desktop/notes.txt", type: "text/plain" }]),
      );
    });
    await vi.waitFor(() => expect(backdropOpacity()).toBeGreaterThan(0.9));

    act(() => {
      root?.render(<Harness zoneDisabled />);
    });
    expect(dropTarget().acceptsFiles).toBe(false);
    await vi.waitFor(() => expect(backdropOpacity()).toBeLessThan(0.05));
  });

  it("ignores sinkless zones, suppressed sinks, and bubbling in-app view drags", () => {
    const onGenericFiles = vi.fn();

    // True sinkless zone (e.g. archived agent with no useFileDrop consumer mounted).
    act(() => {
      root?.render(
        <TestFileDropZone>
          <Text>Archived agent</Text>
        </TestFileDropZone>,
      );
    });

    const sinklessEnter = makeDropEvent([{ path: "/Users/mo/Desktop/a.txt" }]);
    act(() => {
      dropTarget().onDragEnter(sinklessEnter);
    });
    expect(sinklessEnter.stopPropagation).toHaveBeenCalledTimes(1);
    expect(backdropOpacity()).toBe(0);

    const sinklessDrop = makeDropEvent([{ path: "/Users/mo/Desktop/a.txt" }]);
    act(() => {
      dropTarget().onDrop(sinklessDrop);
    });
    expect(sinklessDrop.stopPropagation).toHaveBeenCalledTimes(1);

    function SuppressedHarness({ suppressed }: { suppressed: boolean }) {
      return (
        <TestFileDropZone>
          <Sink suppressed={suppressed} />
        </TestFileDropZone>
      );
    }

    function Sink({ suppressed }: { suppressed: boolean }) {
      useFileDrop({ onGenericFiles }, { disabled: suppressed });
      return <Text>Composer</Text>;
    }

    // Suppressed sink rejects drag enter and drop cleanly.
    act(() => {
      root?.render(<SuppressedHarness suppressed={true} />);
    });

    act(() => {
      dropTarget().onDragEnter(makeDropEvent([{ path: "/Users/mo/Desktop/a.txt" }]));
    });
    expect(backdropOpacity()).toBe(0);

    act(() => {
      dropTarget().onDrop(makeDropEvent([{ path: "/Users/mo/Desktop/a.txt" }]));
    });
    expect(onGenericFiles).not.toHaveBeenCalled();

    // Active sink ignores bubbling in-app view drags (empty files + source tag) without stopping propagation.
    act(() => {
      root?.render(<SuppressedHarness suppressed={false} />);
    });

    const inAppEnter = makeDropEvent([], { source: 42 });
    act(() => {
      dropTarget().onDragEnter(inAppEnter);
    });
    expect(inAppEnter.stopPropagation).not.toHaveBeenCalled();
    expect(backdropOpacity()).toBe(0);

    const inAppLeave = makeDropEvent([], { source: 42 });
    act(() => {
      dropTarget().onDragLeave(inAppLeave);
    });
    expect(inAppLeave.stopPropagation).not.toHaveBeenCalled();

    const inAppDrop = makeDropEvent([], { source: 42 });
    act(() => {
      dropTarget().onDrop(inAppDrop);
    });
    expect(inAppDrop.stopPropagation).not.toHaveBeenCalled();
    expect(onGenericFiles).not.toHaveBeenCalled();
  });

  it("hands every dropped path, images too, to the sink that is mounted at the drop", async () => {
    const received: Record<"a" | "b", DroppedItem[][]> = { a: [], b: [] };

    function Sink({ name }: { name: "a" | "b" }) {
      useFileDrop({
        onGenericFiles: (items) => {
          received[name].push(items);
        },
      });
      return <Text>{`Agent ${name}`}</Text>;
    }

    function SwitchableHarness({ active }: { active: "a" | "b" }) {
      return (
        <TestFileDropZone>
          <Sink key={active} name={active} />
        </TestFileDropZone>
      );
    }

    act(() => {
      root?.render(<SwitchableHarness active="a" />);
    });

    const draggedFiles = [
      { path: "/Users/mo/Desktop/screenshot.png", type: "image/png" },
      { path: "/Users/mo/Desktop/spec.md", type: "text/markdown" },
      { path: "/Users/mo/Desktop/ignored-folder", isDirectory: true },
    ];

    act(() => {
      dropTarget().onDragEnter(makeDropEvent(draggedFiles));
    });
    await vi.waitFor(() => expect(backdropOpacity()).toBeGreaterThan(0.9));

    const dropEvent = makeDropEvent(draggedFiles);
    act(() => {
      dropTarget().onDrop(dropEvent);
    });
    expect(dropEvent.stopPropagation).toHaveBeenCalledTimes(1);

    // Drop clears the backdrop with no separate dragLeave needed.
    await vi.waitFor(() => expect(backdropOpacity()).toBeLessThan(0.05));

    const notes = [{ path: "/Users/mo/Desktop/notes.txt", type: "text/plain" }];
    act(() => {
      root?.render(<SwitchableHarness active="b" />);
    });
    act(() => {
      dropTarget().onDrop(makeDropEvent(notes));
    });

    expect(received.b).toEqual([[{ kind: "desktop-path", path: "/Users/mo/Desktop/notes.txt" }]]);
    expect(received.a).toEqual([
      [
        { kind: "desktop-path", path: "/Users/mo/Desktop/screenshot.png" },
        { kind: "desktop-path", path: "/Users/mo/Desktop/spec.md" },
        { kind: "desktop-path", path: "/Users/mo/Desktop/ignored-folder", isDirectory: true },
      ],
    ]);
  });
});
