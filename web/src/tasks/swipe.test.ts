import { afterEach, describe, expect, it } from "vitest";
import { direction, swipeStore } from "./swipe";

describe("swipes", () => {
  afterEach(() => localStorage.clear());

  it("tells a swipe from a scroll", () => {
    expect(direction(5, 4)).toBeNull();
    expect(direction(-20, 6)).toBe("swipe");
    expect(direction(20, 18)).toBe("scroll");
    expect(direction(2, 30)).toBe("scroll");
  });

  it("completes to the right and moves to the left, unless chosen otherwise", () => {
    expect(swipeStore.get()).toEqual({ right: "complete", left: "move" });
    swipeStore.set({ right: "none", left: "reschedule" });
    expect(swipeStore.get()).toEqual({ right: "none", left: "reschedule" });
    localStorage.setItem("praxis.swipe", '{"right":"explode","left":"none"}');
    expect(swipeStore.get()).toEqual({ right: "complete", left: "none" });
  });
});
