export interface ViewportSize {
  width: number;
  height: number;
}

export interface ViewportPoint {
  x: number;
  y: number;
}

export interface ViewportTransform {
  scale: number;
  x: number;
  y: number;
}

export interface ViewportScaleLimits {
  minScale: number;
  maxScale: number;
}

export interface ViewportFitOptions {
  padding?: number;
  maxWidth?: number;
  maxHeight?: number;
}

export const FIT_TRANSFORM: ViewportTransform = { scale: 1, x: 0, y: 0 };
export const DOUBLE_TAP_ZOOM_SCALE = 2.5;

// Pinching back to 1 leaves float drift, so fit is a tolerance, not an exact match.
export function isAtFitScale(scale: number): boolean {
  "worklet";
  return Math.abs(scale - FIT_TRANSFORM.scale) <= 0.01;
}

export function isActivePinchUpdate(activeTouches: number, reportedPointers: number): boolean {
  "worklet";
  return activeTouches >= 2 && reportedPointers >= 2;
}

export function isPointInsideTransformedContent(input: {
  point: ViewportPoint;
  transform: ViewportTransform;
  fittedContent: ViewportSize;
  viewport: ViewportSize;
}): boolean {
  "worklet";
  const centerX = input.viewport.width / 2 + input.transform.x;
  const centerY = input.viewport.height / 2 + input.transform.y;
  const halfWidth = (input.fittedContent.width * input.transform.scale) / 2;
  const halfHeight = (input.fittedContent.height * input.transform.scale) / 2;
  return (
    input.point.x >= centerX - halfWidth &&
    input.point.x <= centerX + halfWidth &&
    input.point.y >= centerY - halfHeight &&
    input.point.y <= centerY + halfHeight
  );
}

export function fitContentSize(
  content: ViewportSize,
  viewport: ViewportSize,
  options: ViewportFitOptions = {},
): ViewportSize {
  const padding = options.padding ?? 0;
  const availableWidth = Math.max(
    0,
    Math.min(viewport.width - padding * 2, options.maxWidth ?? Number.POSITIVE_INFINITY),
  );
  const availableHeight = Math.max(
    0,
    Math.min(viewport.height - padding * 2, options.maxHeight ?? Number.POSITIVE_INFINITY),
  );
  const fitScale = Math.min(availableWidth / content.width, availableHeight / content.height);
  return {
    // A fitted edge can round past the available size after scaling.
    width: Math.min(availableWidth, content.width * fitScale),
    height: Math.min(availableHeight, content.height * fitScale),
  };
}

function clampScale(scale: number, limits: ViewportScaleLimits): number {
  return Math.min(limits.maxScale, Math.max(limits.minScale, scale));
}

function clampOffset(offset: number, maximum: number): number {
  if (maximum === 0) {
    return 0;
  }
  return Math.min(maximum, Math.max(-maximum, offset));
}

function panBounds(
  fittedContent: ViewportSize,
  viewport: ViewportSize,
  scale: number,
): ViewportPoint {
  return {
    x: Math.max(0, (fittedContent.width * scale - viewport.width) / 2),
    y: Math.max(0, (fittedContent.height * scale - viewport.height) / 2),
  };
}

export function canPanContent(
  scale: number,
  fittedContent: ViewportSize,
  viewport: ViewportSize,
): boolean {
  const bounds = panBounds(fittedContent, viewport, scale);
  return bounds.x > 0 || bounds.y > 0;
}

export function clampTransform(
  transform: ViewportTransform,
  fittedContent: ViewportSize,
  viewport: ViewportSize,
  limits: ViewportScaleLimits,
): ViewportTransform {
  const scale = clampScale(transform.scale, limits);
  const bounds = panBounds(fittedContent, viewport, scale);
  return {
    scale,
    x: clampOffset(transform.x, bounds.x),
    y: clampOffset(transform.y, bounds.y),
  };
}

export function zoomContentAtPoint(input: {
  transform: ViewportTransform;
  scale: number;
  focalPoint: ViewportPoint;
  fittedContent: ViewportSize;
  viewport: ViewportSize;
  limits: ViewportScaleLimits;
}): ViewportTransform {
  const scale = clampScale(input.scale, input.limits);
  const viewportCenter = {
    x: input.viewport.width / 2,
    y: input.viewport.height / 2,
  };
  const contentPoint = {
    x: (input.focalPoint.x - viewportCenter.x - input.transform.x) / input.transform.scale,
    y: (input.focalPoint.y - viewportCenter.y - input.transform.y) / input.transform.scale,
  };
  return clampTransform(
    {
      scale,
      x: input.focalPoint.x - viewportCenter.x - contentPoint.x * scale,
      y: input.focalPoint.y - viewportCenter.y - contentPoint.y * scale,
    },
    input.fittedContent,
    input.viewport,
    input.limits,
  );
}

export function toggleZoomAtPoint(input: {
  transform: ViewportTransform;
  point: ViewportPoint;
  fittedContent: ViewportSize;
  viewport: ViewportSize;
  limits: ViewportScaleLimits;
}): ViewportTransform {
  if (!isAtFitScale(input.transform.scale)) return FIT_TRANSFORM;
  return zoomContentAtPoint({
    transform: input.transform,
    scale: DOUBLE_TAP_ZOOM_SCALE,
    focalPoint: input.point,
    fittedContent: input.fittedContent,
    viewport: input.viewport,
    limits: input.limits,
  });
}

export function panContent(input: {
  transform: ViewportTransform;
  delta: ViewportPoint;
  fittedContent: ViewportSize;
  viewport: ViewportSize;
  limits: ViewportScaleLimits;
}): ViewportTransform {
  return clampTransform(
    {
      ...input.transform,
      x: input.transform.x + input.delta.x,
      y: input.transform.y + input.delta.y,
    },
    input.fittedContent,
    input.viewport,
    input.limits,
  );
}

export const SWIPE_DISMISS_DISTANCE = 120;
export const SWIPE_DISMISS_FLICK_DISTANCE = 32;
export const SWIPE_DISMISS_FLICK_VELOCITY = 1000;

/** Progress of a vertical drag from 0 to 1, reaching 1 at half the viewport height. */
export function dismissProgressFor(translationY: number, viewportHeight: number): number {
  "worklet";
  return Math.min(1, Math.abs(translationY) / Math.max(1, viewportHeight / 2));
}

export function shouldSwipeDismiss(input: { translationY: number; velocityY: number }): boolean {
  "worklet";
  const distance = Math.abs(input.translationY);
  if (distance >= SWIPE_DISMISS_DISTANCE) return true;
  // A flick against the drag direction is the user taking the drag back.
  return (
    distance >= SWIPE_DISMISS_FLICK_DISTANCE &&
    Math.abs(input.velocityY) >= SWIPE_DISMISS_FLICK_VELOCITY &&
    Math.sign(input.velocityY) === Math.sign(input.translationY)
  );
}

/** Only a drag that is mostly vertical dismisses; a sideways or diagonal one belongs to other gestures. */
export function isVerticalDrag(translationX: number, translationY: number): boolean {
  "worklet";
  return Math.abs(translationY) > Math.abs(translationX);
}

export interface VelocitySample {
  y: number;
  time: number;
}

// A pause before the lift means the finger is at rest, so no fling.
const VELOCITY_STALE_MS = 100;
const VELOCITY_WINDOW_MS = 50;
// Coalesced pointer moves a few ms apart turn one pixel of jitter into a huge speed.
const VELOCITY_MIN_SPAN_MS = 8;

/** Vertical speed in px/s at release, from the moves of the last 50 ms. */
export function releaseVelocityY(samples: readonly VelocitySample[], releaseTime: number): number {
  const last = samples[samples.length - 1];
  if (!last || releaseTime - last.time > VELOCITY_STALE_MS) return 0;
  const first = samples.find((sample) => last.time - sample.time <= VELOCITY_WINDOW_MS);
  if (!first || last.time - first.time < VELOCITY_MIN_SPAN_MS) return 0;
  return (last.y - first.y) / ((last.time - first.time) / 1000);
}
