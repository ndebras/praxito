/** Startup progress on the screen painted by index.html (see docs/web.md). */
type Step = "code" | "session" | "data" | "ready";

declare global {
  interface Window {
    praxisBoot?: (step: Step) => void;
    praxisBootLate?: (message?: string) => void;
  }
}

export function bootStep(step: Step): void {
  window.praxisBoot?.(step);
}

export function bootFailed(message: string): void {
  window.praxisBootLate?.(message);
}
