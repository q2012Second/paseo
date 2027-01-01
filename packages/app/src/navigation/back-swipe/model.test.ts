import { describe, expect, it } from "vitest";
import { createBackSwipeModel, type BackSwipeEvent, type BackSwipeModel } from "./model";

const FRAME_MS = 16;

interface Swipe extends Partial<Pick<BackSwipeEvent, "deltaX" | "deltaY" | "blocked">> {
  at: number;
  count: number;
}

function swipe(model: BackSwipeModel, { at, count, ...event }: Swipe) {
  return Array.from({ length: count }, (_, index) =>
    model.step({
      deltaX: 0,
      deltaY: 0,
      blocked: false,
      ...event,
      timeStamp: at + index * FRAME_MS,
    }),
  );
}

describe("back swipe", () => {
  it("goes back once, when the fingers have moved 100 px to the right", () => {
    const model = createBackSwipeModel();

    expect(swipe(model, { at: 0, count: 6, deltaX: -25 })).toEqual([
      "track",
      "track",
      "track",
      "fire",
      "swallow",
      "swallow",
    ]);
  });

  it.each([
    ["to the left", { deltaX: 40 }],
    ["up and down", { deltaY: -40 }],
    ["diagonally", { deltaX: -40, deltaY: 20 }],
  ])("does not go back when the fingers move %s", (_direction, delta) => {
    const model = createBackSwipeModel();

    expect(new Set(swipe(model, { at: 0, count: 20, ...delta }))).toEqual(new Set(["track"]));
  });

  it("counts vertical movement in both directions against the swipe", () => {
    const model = createBackSwipeModel();

    const steps = Array.from({ length: 20 }, (_, index) =>
      swipe(model, {
        at: index * FRAME_MS,
        count: 1,
        deltaX: -40,
        deltaY: index % 2 === 0 ? 25 : -25,
      }),
    );

    expect(new Set(steps.flat())).toEqual(new Set(["track"]));
  });

  it("goes back once on a swipe right after a vertical scroll", () => {
    const model = createBackSwipeModel();
    swipe(model, { at: 0, count: 20, deltaY: 60 });
    const scrollEnd = 19 * FRAME_MS;

    const steps = swipe(model, { at: scrollEnd + 100, count: 20, deltaX: -30 });

    expect(steps.filter((step) => step === "fire")).toHaveLength(1);
  });

  it("goes back once on a swipe right after a vertical scroll over something else", () => {
    const model = createBackSwipeModel();
    expect(new Set(swipe(model, { at: 0, count: 5, deltaY: 60, blocked: true }))).toEqual(
      new Set(["track"]),
    );

    const steps = swipe(model, { at: 80, count: 20, deltaX: -30 });

    expect(steps.filter((step) => step === "fire")).toHaveLength(1);
  });

  it("starts a gesture at the first sideways event after a vertical scroll", () => {
    const model = createBackSwipeModel();
    expect(model.startsGesture({ deltaX: 0, deltaY: 60, timeStamp: 0 })).toBe(false);
    swipe(model, { at: 0, count: 2, deltaY: 60 });

    expect(model.startsGesture({ deltaX: 0, deltaY: 60, timeStamp: 32 })).toBe(false);
    expect(model.startsGesture({ deltaX: -30, deltaY: 0, timeStamp: 32 })).toBe(true);
    swipe(model, { at: 32, count: 1, deltaX: -30 });
    expect(model.startsGesture({ deltaX: -30, deltaY: 0, timeStamp: 48 })).toBe(false);
  });

  it("lets a vertical scroll through after it went back, and does not go back again", () => {
    const model = createBackSwipeModel();
    expect(swipe(model, { at: 0, count: 2, deltaX: -50 })).toEqual(["track", "fire"]);

    expect(new Set(swipe(model, { at: 32, count: 5, deltaY: -60 }))).toEqual(new Set(["ignore"]));
    expect(new Set(swipe(model, { at: 112, count: 20, deltaX: -50 }))).toEqual(
      new Set(["swallow"]),
    );
  });

  it("swallows inertia until a pause of more than 200 ms, then can go back again", () => {
    const model = createBackSwipeModel();
    expect(swipe(model, { at: 0, count: 2, deltaX: -50 })).toEqual(["track", "fire"]);

    expect(new Set(swipe(model, { at: 32, count: 60, deltaX: -50 }))).toEqual(new Set(["swallow"]));
    const inertiaEnd = 32 + 59 * FRAME_MS;
    expect(swipe(model, { at: inertiaEnd + 200, count: 1, deltaX: -50 })).toEqual(["swallow"]);

    expect(swipe(model, { at: inertiaEnd + 401, count: 2, deltaX: -50 })).toEqual([
      "track",
      "fire",
    ]);
  });

  it("does not go back on one tick of a mouse wheel", () => {
    const model = createBackSwipeModel();

    expect(swipe(model, { at: 0, count: 1, deltaX: -300 })).toEqual(["track"]);
    expect(swipe(model, { at: 500, count: 1, deltaX: -300 })).toEqual(["track"]);
  });

  it("stays blocked for the whole gesture that starts blocked", () => {
    const model = createBackSwipeModel();

    swipe(model, { at: 0, count: 1, deltaX: -50, blocked: true });

    expect(new Set(swipe(model, { at: 16, count: 20, deltaX: -50 }))).toEqual(new Set(["ignore"]));
  });

  it("stays blocked for the rest of a gesture that something else takes over", () => {
    const model = createBackSwipeModel();

    expect(swipe(model, { at: 0, count: 1, deltaX: -50 })).toEqual(["track"]);
    swipe(model, { at: 16, count: 1, deltaX: -50, blocked: true });

    expect(new Set(swipe(model, { at: 32, count: 20, deltaX: -50 }))).toEqual(new Set(["ignore"]));
  });

  it("stays blocked when the fingers wobble as something else takes the gesture over", () => {
    const model = createBackSwipeModel();

    expect(swipe(model, { at: 0, count: 1, deltaX: -50 })).toEqual(["track"]);
    swipe(model, { at: 16, count: 1, deltaY: 50, blocked: true });

    expect(new Set(swipe(model, { at: 32, count: 20, deltaX: -50 }))).toEqual(new Set(["ignore"]));
  });
});
