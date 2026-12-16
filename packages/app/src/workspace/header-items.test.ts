import { describe, expect, it } from "vitest";
import {
  WORKSPACE_HEADER_ITEMS,
  isWorkspaceHeaderItemVisible,
  setWorkspaceHeaderItemVisible,
} from "./header-items";

describe("isWorkspaceHeaderItemVisible", () => {
  it("shows every item when nothing is stored", () => {
    expect(WORKSPACE_HEADER_ITEMS.map((key) => isWorkspaceHeaderItemVisible([], key))).toEqual([
      true,
      true,
    ]);
  });

  it("hides only the item that is switched off", () => {
    const preferences = [{ key: "gitActions", visible: false }];

    expect(isWorkspaceHeaderItemVisible(preferences, "gitActions")).toBe(false);
    expect(isWorkspaceHeaderItemVisible(preferences, "openInEditor")).toBe(true);
  });
});

describe("setWorkspaceHeaderItemVisible", () => {
  it("keeps keys it does not know", () => {
    const next = setWorkspaceHeaderItemVisible(
      [{ key: "futureItem", visible: false }],
      "openInEditor",
      false,
    );

    expect(next).toEqual([
      { key: "futureItem", visible: false },
      { key: "openInEditor", visible: false },
    ]);
  });

  it("keeps one entry per key when an item is switched twice", () => {
    const hidden = setWorkspaceHeaderItemVisible([], "gitActions", false);
    const shown = setWorkspaceHeaderItemVisible(hidden, "gitActions", true);

    expect(shown).toEqual([{ key: "gitActions", visible: true }]);
  });
});
