import { useEffect } from "react";
import { getIsElectron } from "@/constants/platform";
import { useStableEvent } from "@/hooks/use-stable-event";
import type { BackSwipeOptions } from "./index";
import { createBackSwipeModel } from "./model";

export type { BackSwipeOptions } from "./index";

type BackSwipeTarget = Pick<BackSwipeOptions, "ref" | "onBack">;

const LISTENER_OPTIONS = { capture: true, passive: true } as const;

const targets = new Set<BackSwipeTarget>();
const swipe = createBackSwipeModel();
let gestureTarget: BackSwipeTarget | null = null;
let previousEvent: WheelEvent | null = null;

function scrollsSideways(element: Element): boolean {
  if (element.scrollWidth <= element.clientWidth + 1) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return true;
  const { overflowX } = getComputedStyle(element);
  return overflowX === "auto" || overflowX === "scroll";
}

function targetAt(element: Element): BackSwipeTarget | null {
  for (const target of targets) {
    if ((target.ref.current as unknown as Element | null) === element) return target;
  }
  return null;
}

/** The innermost target under the pointer, or null when the gesture means something else there. */
function findGestureTarget(event: WheelEvent): BackSwipeTarget | null {
  // Shift turns a vertical wheel sideways, and a trackpad pinch arrives with Ctrl.
  if (event.shiftKey || event.ctrlKey || !(event.target instanceof Element)) return null;
  for (let element: Element | null = event.target; element; element = element.parentElement) {
    if (scrollsSideways(element)) return null;
    const target = targetAt(element);
    if (target) return target;
  }
  return null;
}

function handleWheel(event: WheelEvent): void {
  // A browser has its own back swipe, and both would go back twice.
  if (!getIsElectron()) return;
  if (swipe.startsGesture(event)) {
    gestureTarget = findGestureTarget(event);
    previousEvent = null;
  }
  const target = gestureTarget;
  const step = swipe.step({
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    timeStamp: event.timeStamp,
    blocked: !target || !targets.has(target) || previousEvent?.defaultPrevented === true,
  });
  previousEvent = event;
  if (step === "fire" || step === "swallow") event.stopPropagation();
  if (step === "fire") target?.onBack();
  releaseUnusedListener();
}

/** A swipe that went back keeps the listener, so its inertia does not reach the next screen. */
function releaseUnusedListener(): void {
  if (targets.size > 0 || swipe.hasFired()) return;
  window.removeEventListener("wheel", handleWheel, LISTENER_OPTIONS);
  gestureTarget = null;
  previousEvent = null;
}

function registerTarget(target: BackSwipeTarget): () => void {
  targets.add(target);
  window.addEventListener("wheel", handleWheel, LISTENER_OPTIONS);
  return () => {
    targets.delete(target);
    releaseUnusedListener();
  };
}

export function useBackSwipe({ ref, enabled, onBack }: BackSwipeOptions): void {
  const goBack = useStableEvent(onBack);
  useEffect(() => {
    if (!enabled) return undefined;
    return registerTarget({ ref, onBack: goBack });
  }, [enabled, goBack, ref]);
}
