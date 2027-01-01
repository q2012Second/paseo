import type { RefObject } from "react";
import type { View } from "react-native";

export interface BackSwipeOptions {
  /** The view the swipe has to start in. */
  ref: RefObject<View | null>;
  enabled: boolean;
  onBack: () => void;
}

/**
 * Goes back on a two-finger trackpad swipe, in the desktop app. The swipe is to the right with
 * natural scrolling, the macOS default.
 */
export function useBackSwipe(_options: BackSwipeOptions): void {
  // Phones have the system back gesture.
}
