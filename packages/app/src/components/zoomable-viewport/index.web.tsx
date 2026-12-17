import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { ReduceMotion, withTiming } from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import {
  FIT_TRANSFORM,
  canPanContent,
  dismissProgressFor,
  fitContentSize,
  isAtFitScale,
  isPointInsideTransformedContent,
  isVerticalDrag,
  panContent,
  releaseVelocityY,
  shouldSwipeDismiss,
  toggleZoomAtPoint,
  zoomContentAtPoint,
  type ViewportPoint,
  type ViewportSize,
  type ViewportTransform,
  type VelocitySample,
} from "./geometry";
import { ViewportToolbar } from "./toolbar";
import type { ZoomableViewportProps } from "./types";

const DEFAULT_MAX_SCALE = 8;
const DEFAULT_MIN_SCALE = 0.25;
const SWIPE_RETURN_MS = 180;
const SWIPE_RETURN_CONFIG = { duration: SWIPE_RETURN_MS, reduceMotion: ReduceMotion.System };
const DRAG_SLOP_PX = 3;
const MAX_VELOCITY_SAMPLES = 8;

interface DragGesture {
  type: "drag";
  pointerId: number;
  startPoint: ViewportPoint;
  startTransform: ViewportTransform;
  // A touch drag at fit size may move the content with the finger instead of panning it.
  // "pending" until the move passes the slop; then the drag direction decides for the whole drag.
  dismiss: "pending" | "yes" | "no";
  samples: VelocitySample[];
}

interface PinchGesture {
  type: "pinch";
  distance: number;
  midpoint: ViewportPoint;
}

type ActiveGesture = DragGesture | PinchGesture;

function midpoint(points: ViewportPoint[]): ViewportPoint {
  return {
    x: (points[0].x + points[1].x) / 2,
    y: (points[0].y + points[1].y) / 2,
  };
}

function distance(points: ViewportPoint[]): number {
  return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
}

function contentTransformCss(transform: ViewportTransform, offsetY: number): string {
  return `translate3d(${transform.x}px, ${transform.y + offsetY}px, 0) scale(${transform.scale})`;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function preventDragStart(event: React.DragEvent<HTMLDivElement>): void {
  event.preventDefault();
}

export function ZoomableViewport({
  contentSize,
  children,
  actions = [],
  accessibilityLabel,
  fit,
  maxScale = DEFAULT_MAX_SCALE,
  minScale = DEFAULT_MIN_SCALE,
  onPressOutsideContent,
  onSwipeDismiss,
  swipeDismissProgress,
  style,
  testID,
  wheelActivation = "modifier",
}: ZoomableViewportProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const dismissOffsetRef = useRef(0);
  const pointersRef = useRef(new Map<number, ViewportPoint>());
  const gestureRef = useRef<ActiveGesture | null>(null);
  const suppressClickRef = useRef(false);
  const transformRef = useRef<ViewportTransform>(FIT_TRANSFORM);
  const [viewport, setViewport] = useState<ViewportSize | null>(null);
  const [transform, setTransform] = useState<ViewportTransform>(FIT_TRANSFORM);
  const [isDragging, setIsDragging] = useState(false);
  const [dismissOffset, setDismissOffset] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusWithin, setIsFocusWithin] = useState(false);
  const [hasTouchInput, setHasTouchInput] = useState(false);
  const fittedContent = useMemo(
    () => (viewport ? fitContentSize(contentSize, viewport, fit) : null),
    [contentSize, fit, viewport],
  );
  const limits = useMemo(() => ({ minScale, maxScale }), [maxScale, minScale]);

  // A running spring-back animation overrides the inline transform, so it must end when the user acts.
  const cancelSpringBack = useCallback(() => {
    contentRef.current?.getAnimations().forEach((animation) => animation.cancel());
  }, []);

  const commitTransform = useCallback(
    (next: ViewportTransform) => {
      cancelSpringBack();
      transformRef.current = next;
      setTransform(next);
    },
    [cancelSpringBack],
  );
  const reset = useCallback(() => commitTransform(FIT_TRANSFORM), [commitTransform]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return;
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => reset(), [contentSize.height, contentSize.width, reset, viewport]);

  const zoomAt = useCallback(
    (scale: number, focalPoint: ViewportPoint) => {
      if (!fittedContent || !viewport) return;
      commitTransform(
        zoomContentAtPoint({
          transform: transformRef.current,
          scale,
          focalPoint,
          fittedContent,
          viewport,
          limits,
        }),
      );
    },
    [commitTransform, fittedContent, limits, viewport],
  );
  const zoomFromCenter = useCallback(
    (factor: number) => {
      if (!viewport) return;
      zoomAt(transformRef.current.scale * factor, {
        x: viewport.width / 2,
        y: viewport.height / 2,
      });
    },
    [viewport, zoomAt],
  );
  const zoomIn = useCallback(() => zoomFromCenter(1.25), [zoomFromCenter]);
  const zoomOut = useCallback(() => zoomFromCenter(0.8), [zoomFromCenter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const activeCanvas = canvas;
    function zoomWithWheel(event: WheelEvent) {
      const hasModifier = event.ctrlKey || event.metaKey;
      if (wheelActivation === "modifier" && !hasModifier) return;
      event.preventDefault();
      const bounds = activeCanvas.getBoundingClientRect();
      const factor = Math.min(1.25, Math.max(0.8, Math.exp(-event.deltaY * 0.01)));
      zoomAt(transformRef.current.scale * factor, {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      });
    }
    activeCanvas.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => activeCanvas.removeEventListener("wheel", zoomWithWheel);
  }, [wheelActivation, zoomAt]);

  const canPanAtCurrentTransform = useCallback(
    () =>
      fittedContent !== null &&
      viewport !== null &&
      canPanContent(transformRef.current.scale, fittedContent, viewport),
    [fittedContent, viewport],
  );

  const dragToDismiss = useCallback(
    (offset: number) => {
      dismissOffsetRef.current = offset;
      setDismissOffset(offset);
      if (swipeDismissProgress && viewport) {
        swipeDismissProgress.value = dismissProgressFor(offset, viewport.height);
      }
    },
    [swipeDismissProgress, viewport],
  );
  const returnFromDismiss = useCallback(
    (animate: boolean) => {
      const from = dismissOffsetRef.current;
      if (from === 0) return;
      dismissOffsetRef.current = 0;
      setDismissOffset(0);
      if (swipeDismissProgress) swipeDismissProgress.value = withTiming(0, SWIPE_RETURN_CONFIG);
      const content = contentRef.current;
      if (!animate || !content || prefersReducedMotion()) return;
      // A CSS transition on the content would also slow wheel zoom, so only this release animates.
      content.animate(
        [
          { transform: contentTransformCss(transformRef.current, from) },
          { transform: contentTransformCss(transformRef.current, 0) },
        ],
        { duration: SWIPE_RETURN_MS, easing: "ease-out" },
      );
    },
    [swipeDismissProgress],
  );

  const beginPointer = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      cancelSpringBack();
      // Clears an offset left by a close that the container declined, and the offset under a pinch.
      returnFromDismiss(false);
      if (event.pointerType !== "mouse") setHasTouchInput(true);
      if (pointersRef.current.size === 0) suppressClickRef.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const points = Array.from(pointersRef.current.values());
      if (points.length >= 2) {
        gestureRef.current = {
          type: "pinch",
          distance: distance(points),
          midpoint: midpoint(points),
        };
        setIsDragging(true);
        return;
      }
      gestureRef.current = {
        type: "drag",
        pointerId: event.pointerId,
        startPoint: points[0],
        startTransform: transformRef.current,
        dismiss:
          onSwipeDismiss !== undefined &&
          event.pointerType !== "mouse" &&
          isAtFitScale(transformRef.current.scale)
            ? "pending"
            : "no",
        samples: [{ y: event.clientY, time: event.timeStamp }],
      };
      setIsDragging(canPanAtCurrentTransform());
    },
    [cancelSpringBack, canPanAtCurrentTransform, onSwipeDismiss, returnFromDismiss],
  );

  const movePointer = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(event.pointerId) || !fittedContent || !viewport) return;
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const gesture = gestureRef.current;
      const points = Array.from(pointersRef.current.values());
      if (gesture?.type === "pinch" && points.length >= 2) {
        suppressClickRef.current = true;
        const nextMidpoint = midpoint(points);
        const nextDistance = distance(points);
        const panned = panContent({
          transform: transformRef.current,
          delta: {
            x: nextMidpoint.x - gesture.midpoint.x,
            y: nextMidpoint.y - gesture.midpoint.y,
          },
          fittedContent,
          viewport,
          limits,
        });
        const next = zoomContentAtPoint({
          transform: panned,
          scale: panned.scale * (nextDistance / gesture.distance),
          focalPoint: nextMidpoint,
          fittedContent,
          viewport,
          limits,
        });
        gestureRef.current = { type: "pinch", distance: nextDistance, midpoint: nextMidpoint };
        commitTransform(next);
        return;
      }
      if (gesture?.type !== "drag" || gesture.pointerId !== event.pointerId) return;
      const dx = event.clientX - gesture.startPoint.x;
      const dy = event.clientY - gesture.startPoint.y;
      const pastSlop = Math.hypot(dx, dy) > DRAG_SLOP_PX;
      if (pastSlop) suppressClickRef.current = true;
      let dismiss = gesture.dismiss;
      if (dismiss === "pending" && pastSlop) dismiss = isVerticalDrag(dx, dy) ? "yes" : "no";
      if (dismiss === "yes") {
        gestureRef.current = {
          ...gesture,
          dismiss,
          samples: [...gesture.samples, { y: event.clientY, time: event.timeStamp }].slice(
            -MAX_VELOCITY_SAMPLES,
          ),
        };
        dragToDismiss(dy);
        return;
      }
      gestureRef.current = { ...gesture, dismiss };
      if (dismiss === "pending") return;
      commitTransform(
        panContent({
          transform: gesture.startTransform,
          delta: {
            x: event.clientX - gesture.startPoint.x,
            y: event.clientY - gesture.startPoint.y,
          },
          fittedContent,
          viewport,
          limits,
        }),
      );
    },
    [commitTransform, dragToDismiss, fittedContent, limits, viewport],
  );

  const endPointer = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const ended = gestureRef.current;
      if (
        ended?.type === "drag" &&
        ended.dismiss === "yes" &&
        ended.pointerId === event.pointerId
      ) {
        const shouldClose =
          event.type === "pointerup" &&
          shouldSwipeDismiss({
            translationY: dismissOffsetRef.current,
            velocityY: releaseVelocityY(ended.samples, event.timeStamp),
          });
        if (shouldClose) onSwipeDismiss?.();
        else returnFromDismiss(true);
      }
      pointersRef.current.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      const remaining = Array.from(pointersRef.current.entries());
      if (remaining.length === 1) {
        const [pointerId, point] = remaining[0];
        gestureRef.current = {
          type: "drag",
          pointerId,
          startPoint: point,
          startTransform: transformRef.current,
          dismiss: "no",
          samples: [],
        };
        setIsDragging(canPanAtCurrentTransform());
        return;
      }
      gestureRef.current = null;
      setIsDragging(false);
    },
    [canPanAtCurrentTransform, onSwipeDismiss, returnFromDismiss],
  );

  const handleCanvasDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!fittedContent || !viewport) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      commitTransform(
        toggleZoomAtPoint({
          transform: transformRef.current,
          point: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
          fittedContent,
          viewport,
          limits,
        }),
      );
    },
    [commitTransform, fittedContent, limits, viewport],
  );

  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      if (!fittedContent || !viewport || !onPressOutsideContent) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      const isInside = isPointInsideTransformedContent({
        point: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
        transform: transformRef.current,
        fittedContent,
        viewport,
      });
      if (!isInside) onPressOutsideContent();
    },
    [fittedContent, onPressOutsideContent, viewport],
  );

  const renderedCanvasStyle = useMemo<React.CSSProperties>(() => {
    let cursor: React.CSSProperties["cursor"] = "default";
    const canPan =
      fittedContent !== null &&
      viewport !== null &&
      canPanContent(transform.scale, fittedContent, viewport);
    if (canPan) cursor = isDragging ? "grabbing" : "grab";
    return { ...canvasDomStyle, cursor };
  }, [fittedContent, isDragging, transform.scale, viewport]);
  const renderedContentStyle = useMemo<React.CSSProperties>(
    () => ({
      ...contentDomStyle,
      width: fittedContent?.width ?? 0,
      height: fittedContent?.height ?? 0,
      transform: contentTransformCss(transform, dismissOffset),
    }),
    [dismissOffset, fittedContent, transform],
  );
  const controlsVisible = isHovered || isFocusWithin || hasTouchInput;
  const handleFocus = useCallback(() => setIsFocusWithin(true), []);
  const handleBlur = useCallback(() => setIsFocusWithin(false), []);
  const handleMouseEnter = useCallback(() => setIsHovered(true), []);
  const handleMouseLeave = useCallback(() => setIsHovered(false), []);

  return (
    <View style={[styles.root, style]} testID={testID}>
      <div
        aria-label={accessibilityLabel}
        data-testid={testID ? `${testID}-canvas` : undefined}
        onClick={handleCanvasClick}
        onDoubleClick={handleCanvasDoubleClick}
        onDragStart={preventDragStart}
        onFocusCapture={handleFocus}
        onBlurCapture={handleBlur}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onPointerCancel={endPointer}
        onPointerDown={beginPointer}
        onPointerMove={movePointer}
        onPointerUp={endPointer}
        ref={canvasRef}
        role={accessibilityLabel ? "img" : undefined}
        style={renderedCanvasStyle}
      >
        <div ref={contentRef} style={renderedContentStyle}>
          {children}
        </div>
      </div>
      <div
        onBlurCapture={handleBlur}
        onFocusCapture={handleFocus}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={toolbarDomStyle}
      >
        <ViewportToolbar
          actions={actions}
          maxScale={maxScale}
          minScale={minScale}
          onReset={reset}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          scale={transform.scale}
          visible={controlsVisible}
        />
      </div>
    </View>
  );
}

const styles = StyleSheet.create(() => ({
  root: { flex: 1, minHeight: 0, overflow: "hidden", position: "relative" },
}));

const canvasDomStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  touchAction: "none",
  userSelect: "none",
};
const contentDomStyle: React.CSSProperties = {
  flexShrink: 0,
  transformOrigin: "center center",
};
const toolbarDomStyle: React.CSSProperties = {
  position: "absolute",
  top: 0,
  right: 0,
  width: 200,
  height: 48,
  zIndex: 1,
};
