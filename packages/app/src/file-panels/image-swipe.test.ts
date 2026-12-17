import { describe, expect, it } from "vitest";
import { imageSwipeCloses } from "./image-swipe";

describe("imageSwipeCloses", () => {
  it("closes on a swipe in the compact sheet only", () => {
    expect(imageSwipeCloses("sheet", true)).toBe(true);
    expect(imageSwipeCloses("sheet", false)).toBe(false);
    expect(imageSwipeCloses("main", true)).toBe(false);
    expect(imageSwipeCloses("explorer", true)).toBe(false);
    expect(imageSwipeCloses("main", false)).toBe(false);
  });
});
