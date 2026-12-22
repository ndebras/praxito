import { browserStore } from "../app/browserStore";

export const SWIPE_LABELS = { complete: "Complete", move: "Move to project", reschedule: "Reschedule", none: "No gesture" } as const;
export type SwipeAction = keyof typeof SWIPE_LABELS;
export type SwipeActions = { right: SwipeAction; left: SwipeAction };

const DEFAULTS: SwipeActions = { right: "complete", left: "move" };
const known = (action: unknown, fallback: SwipeAction) => (typeof action === "string" && action in SWIPE_LABELS ? (action as SwipeAction) : fallback);

/** What swiping a task does on this device (VUE-11). */
export const swipeStore = browserStore<SwipeActions>("praxis.swipe", DEFAULTS, (saved) => {
  const { right, left } = saved as Partial<SwipeActions>;
  return { right: known(right, DEFAULTS.right), left: known(left, DEFAULTS.left) };
});

/** Pixels a finger moves before it is a swipe, or a scroll. */
const SLOP = 10;
/** Pixels to go for the action to happen on release. */
export const SWIPE_DISTANCE = 96;
/** The sides of the screen belong to the Back gesture of the phone. */
export const SCREEN_EDGE = 24;

/** Whether a finger that moved by this much swipes, scrolls, or has not said yet. */
export function direction(dx: number, dy: number): "swipe" | "scroll" | null {
  if (Math.abs(dx) > SLOP && Math.abs(dx) > 1.5 * Math.abs(dy)) return "swipe";
  return Math.max(Math.abs(dx), Math.abs(dy)) > SLOP ? "scroll" : null;
}
