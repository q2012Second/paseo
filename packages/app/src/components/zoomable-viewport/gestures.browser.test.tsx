import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp } from "vitest/browser";
import { ZoomableViewport } from "./index.web";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

async function settle() {
  await act(async () => {
    await nextFrame();
    await nextFrame();
  });
}

function canvas(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-testid="viewport-canvas"]');
  if (!element) throw new Error("canvas not rendered");
  return element;
}

function content(): HTMLElement {
  const element = canvas().firstElementChild;
  if (!(element instanceof HTMLElement)) throw new Error("content not rendered");
  return element;
}

function contentTransform(): string {
  return content().style.transform;
}

/** Parses `translate3d(x, y, 0) scale(s)`; touch coordinates go through the frame scale, so values drift. */
function parsedTransform(): { x: number; y: number; scale: number } {
  const match = /translate3d\(([-\d.e]+)px, ([-\d.e]+)px, [^)]*\) scale\(([-\d.e]+)\)/.exec(
    contentTransform(),
  );
  if (!match) throw new Error(`unexpected transform: ${contentTransform()}`);
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) };
}

/** Converts a point in the test frame to the top page, which draws the frame scaled to fit. */
function toPage(x: number, y: number): { x: number; y: number } {
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame ? frame.width / window.innerWidth : 1;
  return { x: x * scale, y: y * scale };
}

function canvasPoint(x: number, y: number): { x: number; y: number } {
  const bounds = canvas().getBoundingClientRect();
  return toPage(bounds.left + x, bounds.top + y);
}

async function doubleClickAt(x: number, y: number) {
  const bounds = canvas().getBoundingClientRect();
  await act(async () => {
    canvas().dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        clientX: bounds.left + x,
        clientY: bounds.top + y,
      }),
    );
  });
  await settle();
}

async function wait(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

interface Point {
  x: number;
  y: number;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
  await settle();
}

/** A one-finger touch drag with real touch input; `release: false` keeps the finger down. */
async function touchDrag(
  from: Point,
  to: Point,
  options: { stepDelayMs: number; release?: boolean },
) {
  const session = cdp();
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const send = (type: "touchStart" | "touchMove", point: Point) =>
    act(async () => {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: [canvasPoint(point.x, point.y)],
      });
    });
  await send("touchStart", from);
  const steps = 8;
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    });
    await wait(options.stepDelayMs);
  }
  if (options.release === false) return;
  await touchRelease();
}

async function touchRelease(options: { settle?: boolean } = {}) {
  await act(async () => {
    await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
  if (options.settle !== false) await settle();
}

async function mouseDrag(from: Point, to: Point) {
  const session = cdp();
  const send = (type: "mousePressed" | "mouseMoved" | "mouseReleased", point: Point) =>
    act(async () => {
      await session.send("Input.dispatchMouseEvent", {
        type,
        ...canvasPoint(point.x, point.y),
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      });
    });
  await send("mousePressed", from);
  const steps = 8;
  for (let step = 1; step <= steps; step += 1) {
    await send("mouseMoved", {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    });
  }
  await send("mouseReleased", to);
  await settle();
}

// 1600x1000 content fits as 800x500 inside the 800x600 viewport.
const CONTENT_SIZE = { width: 1600, height: 1000 };
const VIEWPORT_STYLE = { flex: 1 };
const FILL_STYLE = { width: "100%", height: "100%", background: "#3a7" };
const FIT_CSS = "translate3d(0px, 0px, 0px) scale(1)";
const CENTER = { x: 400, y: 300 };
// Above the 800x500 content, so a click that survives a swipe would hit the backdrop.
const OUTSIDE_CONTENT = { x: 400, y: 20 };

let progress: SharedValue<number> | null = null;

function progressValue(): number | undefined {
  return progress?.value;
}

interface HarnessProps {
  onSwipeDismiss?: () => void;
  onPressOutsideContent?: () => void;
}

function Harness({ onSwipeDismiss, onPressOutsideContent }: HarnessProps) {
  const swipeProgress = useSharedValue(0);
  progress = swipeProgress;
  return (
    <ZoomableViewport
      contentSize={CONTENT_SIZE}
      onPressOutsideContent={onPressOutsideContent}
      onSwipeDismiss={onSwipeDismiss}
      style={VIEWPORT_STYLE}
      swipeDismissProgress={swipeProgress}
      testID="viewport"
      wheelActivation="always"
    >
      <div style={FILL_STYLE} />
    </ZoomableViewport>
  );
}

describe("ZoomableViewport gestures", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;top:0;width:800px;height:600px;display:flex;";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    act(() => root.unmount());
    host.remove();
    progress = null;
  });

  async function renderViewport(props: HarnessProps = {}) {
    await act(async () => {
      root.render(<Harness {...props} />);
    });
    await settle();
  }

  describe("double click", () => {
    it("zooms a fitted image to 2.5x around the clicked point", async () => {
      await renderViewport();
      expect(contentTransform()).toBe(FIT_CSS);

      await doubleClickAt(600, 300);

      // The content point 200px right of center ends up under the pointer: 600 - 400 - 200 * 2.5.
      expect(contentTransform()).toBe("translate3d(-300px, 0px, 0px) scale(2.5)");
    });

    it("returns a zoomed image to fit on the next double click", async () => {
      await renderViewport();

      await doubleClickAt(600, 300);
      await doubleClickAt(500, 200);

      expect(contentTransform()).toBe(FIT_CSS);
    });

    it("keeps the zoom-in button working", async () => {
      await renderViewport();
      const zoomIn = document.querySelector<HTMLElement>(
        '[data-testid="zoomable-viewport-toolbar"] [role="button"]',
      );
      if (!zoomIn) throw new Error("zoom in button not rendered");

      await click(zoomIn);

      expect(contentTransform()).toBe("translate3d(0px, 0px, 0px) scale(1.25)");
    });
  });

  describe("swipe to dismiss", () => {
    it("closes on a touch swipe past the threshold, without a backdrop click", async () => {
      const onSwipeDismiss = vi.fn();
      const onPressOutsideContent = vi.fn();
      await renderViewport({ onSwipeDismiss, onPressOutsideContent });

      await touchDrag(
        OUTSIDE_CONTENT,
        { x: OUTSIDE_CONTENT.x, y: OUTSIDE_CONTENT.y + 160 },
        { stepDelayMs: 20 },
      );
      // The click that follows a touch release lands on the backdrop; the swipe must swallow it.
      await click(canvas());

      expect(onSwipeDismiss).toHaveBeenCalledTimes(1);
      expect(onPressOutsideContent).not.toHaveBeenCalled();
    });

    it("moves the content with the finger and reports progress", async () => {
      await renderViewport({ onSwipeDismiss: vi.fn() });

      await touchDrag(
        CENTER,
        { x: CENTER.x, y: CENTER.y + 150 },
        { stepDelayMs: 20, release: false },
      );

      const moved = parsedTransform();
      expect(moved.x).toBeCloseTo(0, 1);
      expect(moved.y).toBeCloseTo(150, 1);
      expect(moved.scale).toBe(1);
      // 150px of a 600px viewport is half of the half-height distance.
      expect(progress?.value).toBeCloseTo(0.5, 2);
      await touchRelease();
    });

    it("does not close or move the content on a sideways drag", async () => {
      const onSwipeDismiss = vi.fn();
      await renderViewport({ onSwipeDismiss });

      await touchDrag(
        CENTER,
        { x: CENTER.x + 200, y: CENTER.y + 60 },
        { stepDelayMs: 20, release: false },
      );

      expect(parsedTransform().y).toBeCloseTo(0, 1);
      expect(parsedTransform().x).toBeCloseTo(0, 1);
      expect(progress?.value).toBe(0);
      await touchRelease();

      expect(onSwipeDismiss).not.toHaveBeenCalled();
      expect(contentTransform()).toBe(FIT_CSS);
      expect(progress?.value).toBe(0);
    });

    it("shows a double click made right after a short swipe", async () => {
      await renderViewport({ onSwipeDismiss: vi.fn() });
      await touchDrag(
        CENTER,
        { x: CENTER.x, y: CENTER.y + 24 },
        { stepDelayMs: 60, release: false },
      );
      await touchRelease({ settle: false });
      expect(content().getAnimations()).toHaveLength(1);

      await doubleClickAt(600, 300);

      expect(content().getAnimations()).toHaveLength(0);
      expect(contentTransform()).toBe("translate3d(-300px, 0px, 0px) scale(2.5)");
    });

    it("springs a short slow swipe back to rest", async () => {
      const onSwipeDismiss = vi.fn();
      await renderViewport({ onSwipeDismiss });

      await touchDrag(CENTER, { x: CENTER.x, y: CENTER.y + 24 }, { stepDelayMs: 60 });

      expect(onSwipeDismiss).not.toHaveBeenCalled();
      expect(contentTransform()).toBe(FIT_CSS);
      await expect.poll(progressValue).toBe(0);
    });

    it("animates the spring-back unless reduced motion is requested", async () => {
      await renderViewport({ onSwipeDismiss: vi.fn() });
      await touchDrag(
        CENTER,
        { x: CENTER.x, y: CENTER.y + 24 },
        { stepDelayMs: 60, release: false },
      );
      await touchRelease({ settle: false });
      expect(content().getAnimations()).toHaveLength(1);
      await settle();

      await cdp().send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      try {
        await wait(300);
        await touchDrag(CENTER, { x: CENTER.x, y: CENTER.y + 24 }, { stepDelayMs: 60 });
        expect(content().getAnimations()).toHaveLength(0);
        expect(contentTransform()).toBe(FIT_CSS);
      } finally {
        await cdp().send("Emulation.setEmulatedMedia", { features: [] });
      }
    });

    it("pans instead of closing when the image is zoomed in", async () => {
      const onSwipeDismiss = vi.fn();
      await renderViewport({ onSwipeDismiss });
      await doubleClickAt(CENTER.x, CENTER.y);
      expect(contentTransform()).toBe("translate3d(0px, 0px, 0px) scale(2.5)");

      await touchDrag(CENTER, { x: CENTER.x - 80, y: CENTER.y - 160 }, { stepDelayMs: 20 });

      expect(onSwipeDismiss).not.toHaveBeenCalled();
      const panned = parsedTransform();
      expect(panned.x).toBeCloseTo(-80, 1);
      expect(panned.y).toBeCloseTo(-160, 1);
      expect(panned.scale).toBe(2.5);
    });

    it("ignores a mouse drag at fit size", async () => {
      const onSwipeDismiss = vi.fn();
      await renderViewport({ onSwipeDismiss });

      await mouseDrag(CENTER, { x: CENTER.x, y: CENTER.y + 200 });

      expect(onSwipeDismiss).not.toHaveBeenCalled();
      expect(contentTransform()).toBe(FIT_CSS);
    });

    it("does nothing at fit size when no swipe handler is given", async () => {
      const onPressOutsideContent = vi.fn();
      await renderViewport({ onPressOutsideContent });

      await touchDrag(CENTER, { x: CENTER.x, y: CENTER.y + 200 }, { stepDelayMs: 20 });

      expect(contentTransform()).toBe(FIT_CSS);
      expect(progress?.value).toBe(0);
      expect(onPressOutsideContent).not.toHaveBeenCalled();
    });
  });
});
