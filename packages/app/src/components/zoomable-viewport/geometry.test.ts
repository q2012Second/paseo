import { describe, expect, it } from "vitest";
import {
  FIT_TRANSFORM,
  canPanContent,
  clampTransform,
  fitContentSize,
  isActivePinchUpdate,
  isAtFitScale,
  isPointInsideTransformedContent,
  isVerticalDrag,
  panContent,
  releaseVelocityY,
  shouldSwipeDismiss,
  dismissProgressFor,
  toggleZoomAtPoint,
  zoomContentAtPoint,
} from "./geometry";

const viewport = { width: 800, height: 600 };
const fittedContent = { width: 800, height: 400 };

describe("zoomable viewport geometry", () => {
  it("rejects Android's terminal pinch update after a touch has lifted", () => {
    expect(isActivePinchUpdate(1, 2)).toBe(false);
    expect(isActivePinchUpdate(2, 2)).toBe(true);
  });

  it("fits content inside the viewport without changing its aspect ratio", () => {
    expect(fitContentSize({ width: 1600, height: 800 }, viewport)).toEqual(fittedContent);
    expect(fitContentSize({ width: 400, height: 800 }, viewport)).toEqual({
      width: 300,
      height: 600,
    });
  });

  it("fits within presentation padding and caps without shrinking the zoom viewport", () => {
    expect(
      fitContentSize({ width: 1600, height: 800 }, viewport, {
        padding: 20,
        maxWidth: 600,
        maxHeight: 500,
      }),
    ).toEqual({ width: 600, height: 300 });
  });

  it("distinguishes backdrop taps from taps on transformed content", () => {
    expect(
      isPointInsideTransformedContent({
        point: { x: 400, y: 300 },
        transform: FIT_TRANSFORM,
        fittedContent,
        viewport,
      }),
    ).toBe(true);
    expect(
      isPointInsideTransformedContent({
        point: { x: 400, y: 50 },
        transform: FIT_TRANSFORM,
        fittedContent,
        viewport,
      }),
    ).toBe(false);
    expect(
      isPointInsideTransformedContent({
        point: { x: 10, y: 10 },
        transform: { scale: 2, x: 0, y: 0 },
        fittedContent,
        viewport,
      }),
    ).toBe(true);
  });

  it("returns to the centered fit transform at the minimum scale", () => {
    expect(
      clampTransform({ scale: 0.5, x: 200, y: -200 }, fittedContent, viewport, {
        minScale: 1,
        maxScale: 8,
      }),
    ).toEqual(FIT_TRANSFORM);
  });

  it("keeps the focal content point under the cursor while zooming", () => {
    expect(
      zoomContentAtPoint({
        transform: FIT_TRANSFORM,
        scale: 2,
        focalPoint: { x: 600, y: 300 },
        fittedContent,
        viewport,
        limits: { minScale: 1, maxScale: 8 },
      }),
    ).toEqual({ scale: 2, x: -200, y: 0 });
  });

  it("clamps panning to the scaled content edges", () => {
    expect(
      panContent({
        transform: { scale: 2, x: 0, y: 0 },
        delta: { x: 900, y: -900 },
        fittedContent,
        viewport,
        limits: { minScale: 1, maxScale: 8 },
      }),
    ).toEqual({ scale: 2, x: 400, y: -100 });
  });

  it("allows Mermaid consumers to zoom below fit without inventing translation", () => {
    expect(
      clampTransform({ scale: 0.25, x: 100, y: 100 }, fittedContent, viewport, {
        minScale: 0.25,
        maxScale: 8,
      }),
    ).toEqual({ scale: 0.25, x: 0, y: 0 });
  });

  it("can pan only when the scaled content overflows the viewport on some axis", () => {
    expect(canPanContent(1, fittedContent, viewport)).toBe(false);
    // Zoomed above 100% but still fits on both axes.
    expect(canPanContent(1, { width: 400, height: 300 }, viewport)).toBe(false);
    expect(canPanContent(1.25, { width: 600, height: 400 }, viewport)).toBe(false);
    // Overflows width only.
    expect(canPanContent(1.25, fittedContent, viewport)).toBe(true);
    // Overflows height only.
    expect(canPanContent(1.25, { width: 400, height: 500 }, viewport)).toBe(true);
    expect(canPanContent(0.5, fittedContent, viewport)).toBe(false);
  });

  it("treats scales within float drift of 1 as fit", () => {
    expect(isAtFitScale(1)).toBe(true);
    expect(isAtFitScale(1.005)).toBe(true);
    expect(isAtFitScale(1.02)).toBe(false);
    expect(isAtFitScale(0.9)).toBe(false);
  });

  describe("toggleZoomAtPoint", () => {
    const limits = { minScale: 1, maxScale: 8 };

    it("zooms a fitted image to 2.5x around the point", () => {
      expect(
        toggleZoomAtPoint({
          transform: FIT_TRANSFORM,
          point: { x: 600, y: 300 },
          fittedContent,
          viewport,
          limits,
        }),
      ).toEqual({ scale: 2.5, x: -300, y: 0 });
    });

    it("clamps the zoomed image to the viewport edges for a point near a corner", () => {
      expect(
        toggleZoomAtPoint({
          transform: FIT_TRANSFORM,
          point: { x: 790, y: 10 },
          fittedContent,
          viewport,
          limits,
        }),
      ).toEqual({ scale: 2.5, x: -585, y: 200 });
    });

    it("returns a zoomed image to fit", () => {
      expect(
        toggleZoomAtPoint({
          transform: { scale: 2, x: -100, y: 40 },
          point: { x: 600, y: 300 },
          fittedContent,
          viewport,
          limits,
        }),
      ).toEqual(FIT_TRANSFORM);
    });

    it("returns a diagram zoomed out below fit to fit", () => {
      expect(
        toggleZoomAtPoint({
          transform: { scale: 0.5, x: 0, y: 0 },
          point: { x: 600, y: 300 },
          fittedContent,
          viewport,
          limits: { minScale: 0.25, maxScale: 8 },
        }),
      ).toEqual(FIT_TRANSFORM);
    });
  });

  describe("swipe dismiss", () => {
    it("closes on a long drag in either direction", () => {
      expect(shouldSwipeDismiss({ translationY: 120, velocityY: 0 })).toBe(true);
      expect(shouldSwipeDismiss({ translationY: -120, velocityY: 0 })).toBe(true);
      expect(shouldSwipeDismiss({ translationY: 119, velocityY: 0 })).toBe(false);
    });

    it("closes on a short flick that continues in the drag direction", () => {
      expect(shouldSwipeDismiss({ translationY: 40, velocityY: 1500 })).toBe(true);
      expect(shouldSwipeDismiss({ translationY: -40, velocityY: -1500 })).toBe(true);
    });

    it("keeps the image when a flick reverses, is too short or too slow", () => {
      expect(shouldSwipeDismiss({ translationY: 40, velocityY: -1500 })).toBe(false);
      expect(shouldSwipeDismiss({ translationY: 31, velocityY: 1500 })).toBe(false);
      expect(shouldSwipeDismiss({ translationY: 40, velocityY: 999 })).toBe(false);
    });

    it("reports drag progress up to half the viewport height", () => {
      expect(dismissProgressFor(0, 600)).toBe(0);
      expect(dismissProgressFor(75, 600)).toBe(0.25);
      expect(dismissProgressFor(-150, 600)).toBe(0.5);
      expect(dismissProgressFor(300, 600)).toBe(1);
      expect(dismissProgressFor(900, 600)).toBe(1);
    });

    it("stays finite for an unmeasured viewport", () => {
      expect(dismissProgressFor(0, 0)).toBe(0);
      expect(dismissProgressFor(50, 0)).toBe(1);
    });

    it("counts only a mostly vertical drag as a swipe", () => {
      expect(isVerticalDrag(5, 40)).toBe(true);
      expect(isVerticalDrag(-5, -40)).toBe(true);
      expect(isVerticalDrag(200, 60)).toBe(false);
      expect(isVerticalDrag(30, 30)).toBe(false);
    });

    it("measures a fresh fast release over the last 50 ms", () => {
      const samples = [
        { y: 0, time: 0 },
        { y: 20, time: 20 },
        { y: 60, time: 40 },
      ];
      expect(releaseVelocityY(samples, 45)).toBeCloseTo(1500, 5);
    });

    it("reports no speed when the finger rested before the release", () => {
      const samples = [
        { y: 0, time: 0 },
        { y: 60, time: 40 },
      ];
      expect(releaseVelocityY(samples, 141)).toBe(0);
      expect(releaseVelocityY([], 0)).toBe(0);
    });

    it("ignores samples too close in time to give a speed", () => {
      const samples = [
        { y: 0, time: 100 },
        { y: 30, time: 102 },
      ];
      expect(releaseVelocityY(samples, 105)).toBe(0);
    });
  });
});
