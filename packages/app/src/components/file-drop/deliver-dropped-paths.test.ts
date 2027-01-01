import { describe, expect, it } from "vitest";
import { deliverDroppedPaths, normalizeDroppedPaths } from "./deliver-dropped-paths";
import type { DroppedItem } from "./types";

describe("normalizeDroppedPaths", () => {
  it("drops blank or missing paths and preserves directory markers", () => {
    expect(
      normalizeDroppedPaths([
        { path: "/Users/mo/Desktop/shot.png" },
        { path: "   " },
        { path: undefined },
        { path: "/Users/mo/Desktop/folder.png", isDirectory: true },
      ]),
    ).toEqual([
      { kind: "desktop-path", path: "/Users/mo/Desktop/shot.png" },
      { kind: "desktop-path", path: "/Users/mo/Desktop/folder.png", isDirectory: true },
    ]);
  });
});

describe("deliverDroppedPaths", () => {
  it("routes raster images, generic files, and directories to the sink in one batch", () => {
    const genericBatches: DroppedItem[][] = [];

    deliverDroppedPaths({
      items: normalizeDroppedPaths([
        { path: "/Users/mo/Desktop/shot.png" },
        { path: "/Users/mo/Desktop/notes.md" },
        { path: "/Users/mo/Desktop/folder.png", isDirectory: true },
        { path: "   " },
      ]),
      sink: {
        onGenericFiles: (items) => {
          genericBatches.push(items);
        },
      },
    });

    expect(genericBatches).toEqual([
      [
        { kind: "desktop-path", path: "/Users/mo/Desktop/shot.png" },
        { kind: "desktop-path", path: "/Users/mo/Desktop/notes.md" },
        { kind: "desktop-path", path: "/Users/mo/Desktop/folder.png", isDirectory: true },
      ],
    ]);
  });

  it("does not tell the sink about a drop that held no paths", () => {
    const genericBatches: DroppedItem[][] = [];

    deliverDroppedPaths({
      items: normalizeDroppedPaths([{ path: "   " }]),
      sink: {
        onGenericFiles: (items) => {
          genericBatches.push(items);
        },
      },
    });

    expect(genericBatches).toEqual([]);
  });
});
