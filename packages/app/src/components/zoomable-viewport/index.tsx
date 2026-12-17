import { useCallback, useEffect, useMemo, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import {
  FIT_TRANSFORM,
  fitContentSize,
  isActivePinchUpdate,
  dismissProgressFor,
  isAtFitScale,
  isPointInsideTransformedContent,
  isVerticalDrag,
  shouldSwipeDismiss,
  toggleZoomAtPoint,
  zoomContentAtPoint,
  type ViewportSize,
} from "./geometry";
import { ViewportToolbar } from "./toolbar";
import type { ZoomableViewportProps } from "./types";

const DEFAULT_MAX_SCALE = 8;
const DEFAULT_MIN_SCALE = 0.25;
const ZOOM_TOGGLE_CONFIG = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const SWIPE_RETURN_CONFIG = {
  damping: 24,
  stiffness: 260,
  reduceMotion: ReduceMotion.System,
} as const;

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
}: ZoomableViewportProps) {
  const [viewport, setViewport] = useState<ViewportSize | null>(null);
  const [toolbarScale, setToolbarScale] = useState(1);
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  const pinchReady = useSharedValue(false);
  const pinchTouchCount = useSharedValue(0);
  const dismissing = useSharedValue(false);
  const fittedContent = useMemo(
    () => (viewport ? fitContentSize(contentSize, viewport, fit) : null),
    [contentSize, fit, viewport],
  );

  const reset = useCallback(() => {
    scale.value = FIT_TRANSFORM.scale;
    translateX.value = FIT_TRANSFORM.x;
    translateY.value = FIT_TRANSFORM.y;
    setToolbarScale(FIT_TRANSFORM.scale);
  }, [scale, translateX, translateY]);

  useEffect(() => reset(), [contentSize.height, contentSize.width, reset, viewport]);

  const toggleZoomAt = useCallback(
    (x: number, y: number) => {
      if (!fittedContent || !viewport) return;
      const next = toggleZoomAtPoint({
        transform: { scale: scale.value, x: translateX.value, y: translateY.value },
        point: { x, y },
        fittedContent,
        viewport,
        limits: { minScale, maxScale },
      });
      scale.value = withTiming(next.scale, ZOOM_TOGGLE_CONFIG);
      translateX.value = withTiming(next.x, ZOOM_TOGGLE_CONFIG);
      translateY.value = withTiming(next.y, ZOOM_TOGGLE_CONFIG);
      setToolbarScale(next.scale);
    },
    [fittedContent, maxScale, minScale, scale, translateX, translateY, viewport],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .onBegin(() => {
          // A close that the container declined leaves the content displaced and the backdrop faded.
          if (isAtFitScale(scale.value)) {
            translateY.value = FIT_TRANSFORM.y;
            if (swipeDismissProgress) swipeDismissProgress.value = 0;
          }
          startX.value = translateX.value;
          startY.value = translateY.value;
        })
        .onStart((event) => {
          // At activation, so a tap never starts a dismiss.
          dismissing.value =
            onSwipeDismiss !== undefined &&
            isAtFitScale(scale.value) &&
            isVerticalDrag(event.translationX, event.translationY);
        })
        .onUpdate((event) => {
          if (!fittedContent || !viewport) return;
          if (dismissing.value) {
            translateY.value = event.translationY;
            if (swipeDismissProgress) {
              swipeDismissProgress.value = dismissProgressFor(event.translationY, viewport.height);
            }
            return;
          }
          if (scale.value <= minScale) return;
          const maxX = Math.max(0, (fittedContent.width * scale.value - viewport.width) / 2);
          const maxY = Math.max(0, (fittedContent.height * scale.value - viewport.height) / 2);
          translateX.value = Math.min(maxX, Math.max(-maxX, startX.value + event.translationX));
          translateY.value = Math.min(maxY, Math.max(-maxY, startY.value + event.translationY));
        })
        .onFinalize((event, success) => {
          if (!dismissing.value) return;
          dismissing.value = false;
          if (
            success &&
            onSwipeDismiss &&
            shouldSwipeDismiss({
              translationY: event.translationY,
              velocityY: event.velocityY,
            })
          ) {
            runOnJS(onSwipeDismiss)();
            return;
          }
          translateY.value = withSpring(0, SWIPE_RETURN_CONFIG);
          if (swipeDismissProgress) {
            swipeDismissProgress.value = withSpring(0, SWIPE_RETURN_CONFIG);
          }
        }),
    [
      dismissing,
      fittedContent,
      minScale,
      onSwipeDismiss,
      scale,
      startX,
      startY,
      swipeDismissProgress,
      translateX,
      translateY,
      viewport,
    ],
  );

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onTouchesDown((event) => {
          pinchTouchCount.value = event.numberOfTouches;
        })
        .onTouchesUp((event) => {
          pinchTouchCount.value = event.numberOfTouches;
        })
        .onBegin((event) => {
          pinchTouchCount.value = event.numberOfPointers;
          startScale.value = scale.value;
          startX.value = translateX.value;
          startY.value = translateY.value;
          pinchReady.value = false;
        })
        .onUpdate((event) => {
          if (!fittedContent || !viewport) return;
          // Android emits one final pinch update after a finger lifts. Its focal point belongs to
          // the remaining pointer, so applying it makes the content jump as the gesture ends.
          if (!isActivePinchUpdate(pinchTouchCount.value, event.numberOfPointers)) return;
          if (!pinchReady.value) {
            pinchFocalX.value = event.focalX;
            pinchFocalY.value = event.focalY;
            pinchReady.value = true;
          }
          const nextScale = Math.min(maxScale, Math.max(minScale, startScale.value * event.scale));
          const centerX = viewport.width / 2;
          const centerY = viewport.height / 2;
          const contentPointX = (pinchFocalX.value - centerX - startX.value) / startScale.value;
          const contentPointY = (pinchFocalY.value - centerY - startY.value) / startScale.value;
          const nextX = event.focalX - centerX - contentPointX * nextScale;
          const nextY = event.focalY - centerY - contentPointY * nextScale;
          const maxX = Math.max(0, (fittedContent.width * nextScale - viewport.width) / 2);
          const maxY = Math.max(0, (fittedContent.height * nextScale - viewport.height) / 2);
          scale.value = nextScale;
          translateX.value = Math.min(maxX, Math.max(-maxX, nextX));
          translateY.value = Math.min(maxY, Math.max(-maxY, nextY));
        })
        .onFinalize(() => {
          pinchTouchCount.value = 0;
          runOnJS(setToolbarScale)(scale.value);
        }),
    [
      fittedContent,
      maxScale,
      minScale,
      pinchFocalX,
      pinchFocalY,
      pinchReady,
      pinchTouchCount,
      scale,
      startScale,
      startX,
      startY,
      translateX,
      translateY,
      viewport,
    ],
  );
  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((event, success) => {
          if (success) runOnJS(toggleZoomAt)(event.x, event.y);
        }),
    [toggleZoomAt],
  );
  const backdropTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(1)
        .onEnd((event, success) => {
          if (!success || !fittedContent || !viewport || !onPressOutsideContent) return;
          const isInside = isPointInsideTransformedContent({
            point: { x: event.x, y: event.y },
            transform: { scale: scale.value, x: translateX.value, y: translateY.value },
            fittedContent,
            viewport,
          });
          if (!isInside) runOnJS(onPressOutsideContent)();
        }),
    [fittedContent, onPressOutsideContent, scale, translateX, translateY, viewport],
  );
  const tapGesture = useMemo(
    () => Gesture.Exclusive(doubleTapGesture, backdropTapGesture),
    [backdropTapGesture, doubleTapGesture],
  );
  const transformGesture = useMemo(
    () => Gesture.Simultaneous(panGesture, pinchGesture),
    [panGesture, pinchGesture],
  );
  const gesture = useMemo(
    () => Gesture.Exclusive(transformGesture, tapGesture),
    [tapGesture, transformGesture],
  );

  const zoomFromCenter = useCallback(
    (factor: number) => {
      if (!fittedContent || !viewport) return;
      const next = zoomContentAtPoint({
        transform: { scale: scale.value, x: translateX.value, y: translateY.value },
        scale: scale.value * factor,
        focalPoint: { x: viewport.width / 2, y: viewport.height / 2 },
        fittedContent,
        viewport,
        limits: { minScale, maxScale },
      });
      scale.value = next.scale;
      translateX.value = next.x;
      translateY.value = next.y;
      setToolbarScale(next.scale);
    },
    [fittedContent, maxScale, minScale, scale, translateX, translateY, viewport],
  );
  const zoomIn = useCallback(() => zoomFromCenter(1.25), [zoomFromCenter]);
  const zoomOut = useCallback(() => zoomFromCenter(0.8), [zoomFromCenter]);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) setViewport({ width, height });
  }, []);

  const translationStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }],
  }));
  const scaleStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const frameStyle = useMemo(
    () => [
      styles.contentFrame,
      { width: fittedContent?.width ?? 0, height: fittedContent?.height ?? 0 },
      translationStyle,
    ],
    [fittedContent, translationStyle],
  );

  return (
    <View onLayout={handleLayout} style={[styles.root, style]} testID={testID}>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityLabel={accessibilityLabel}
          accessibilityRole={accessibilityLabel ? "image" : undefined}
          style={styles.canvas}
          testID={testID ? `${testID}-canvas` : undefined}
        >
          {fittedContent ? (
            <Animated.View style={frameStyle}>
              <Animated.View style={[styles.content, scaleStyle]}>{children}</Animated.View>
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
      <ViewportToolbar
        actions={actions}
        maxScale={maxScale}
        minScale={minScale}
        onReset={reset}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        scale={toolbarScale}
        visible
      />
    </View>
  );
}

const styles = StyleSheet.create(() => ({
  root: { flex: 1, minHeight: 0, overflow: "hidden", position: "relative" },
  canvas: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  contentFrame: { flexShrink: 0 },
  content: { width: "100%", height: "100%" },
}));
