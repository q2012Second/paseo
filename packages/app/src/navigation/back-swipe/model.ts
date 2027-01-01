/** A longer pause between two wheel events starts a new gesture. */
const GESTURE_GAP_MS = 200;
const BACK_DISTANCE_PX = 100;
/** One tick of a mouse wheel can pass the distance alone. */
const MIN_EVENTS = 2;

export interface BackSwipeMovement {
  /** Negative when the fingers move to the right with natural scrolling, the macOS default. */
  deltaX: number;
  deltaY: number;
  timeStamp: number;
}

export interface BackSwipeEvent extends BackSwipeMovement {
  /** A sideways gesture belongs to something else, such as a list that scrolls sideways. */
  blocked: boolean;
}

/** `fire` goes back. `swallow` is the inertia after it, which nothing else may see. */
export type BackSwipeStep = "ignore" | "track" | "fire" | "swallow";

type Gesture =
  | { state: "tracking"; events: number; back: number; vertical: number }
  | { state: "blocked" }
  | { state: "fired" };

export interface BackSwipeModel {
  /** Whether the event needs a new target: a scroll can move another one under the pointer. */
  startsGesture(event: BackSwipeMovement): boolean;
  /** Whether the current gesture went back, so its inertia can still arrive. */
  hasFired(): boolean;
  step(event: BackSwipeEvent): BackSwipeStep;
}

function newGesture(): Gesture {
  return { state: "tracking", events: 0, back: 0, vertical: 0 };
}

function isVertical({ deltaX, deltaY }: BackSwipeMovement): boolean {
  return Math.abs(deltaY) > Math.abs(deltaX);
}

export function createBackSwipeModel(): BackSwipeModel {
  let gesture: Gesture = { state: "blocked" };
  let lastTimeStamp = Number.NEGATIVE_INFINITY;

  const followsPause = (event: BackSwipeMovement) =>
    event.timeStamp - lastTimeStamp > GESTURE_GAP_MS;

  return {
    startsGesture: (event) =>
      !isVertical(event) &&
      (followsPause(event) || (gesture.state === "tracking" && gesture.events === 0)),
    hasFired: () => gesture.state === "fired",
    step(event) {
      if (followsPause(event)) gesture = newGesture();
      lastTimeStamp = event.timeStamp;

      if (isVertical(event)) {
        // Inertia can wobble, so only a pause ends a gesture that went back or is blocked.
        if (gesture.state !== "tracking") return "ignore";
        // The flag can come one event late, so here it is about the sideways event before.
        if (event.blocked && gesture.events > 0) {
          gesture = { state: "blocked" };
          return "ignore";
        }
        gesture = newGesture();
        return "track";
      }
      if (gesture.state === "fired") return "swallow";
      if (event.blocked) gesture = { state: "blocked" };
      if (gesture.state === "blocked") return "ignore";

      gesture.events += 1;
      gesture.back -= event.deltaX;
      gesture.vertical += Math.abs(event.deltaY);
      if (
        gesture.events < MIN_EVENTS ||
        gesture.back < BACK_DISTANCE_PX ||
        gesture.back <= gesture.vertical * 2
      ) {
        return "track";
      }
      gesture = { state: "fired" };
      return "fire";
    },
  };
}
