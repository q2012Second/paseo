import { describe, expect, test } from "vitest";
import { orderWorkspaceIds } from "./workspace-order.js";

describe("orderWorkspaceIds", () => {
  test("puts workspaces missing from the stored order first, newest first", () => {
    expect(
      orderWorkspaceIds({
        newestFirst: ["newest", "newer", "b", "a"],
        storedOrder: ["a", "b"],
      }),
    ).toEqual(["newest", "newer", "a", "b"]);
  });

  test("leaves out stored workspaces that are gone", () => {
    expect(
      orderWorkspaceIds({ newestFirst: ["b", "a"], storedOrder: ["a", "archived", "b"] }),
    ).toEqual(["a", "b"]);
  });

  test("keeps newest first when the stored order is empty", () => {
    expect(orderWorkspaceIds({ newestFirst: ["b", "a"], storedOrder: [] })).toEqual(["b", "a"]);
  });
});
