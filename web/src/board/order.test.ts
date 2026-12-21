import { describe, expect, it } from "vitest";
import { columnOf, moveCard, siblingIndex } from "./order";

const order = { a: ["1", "2", "3"], b: ["4"], c: [] };

describe("board order", () => {
  it("finds the column of a card", () => {
    expect(columnOf(order, "4")).toBe("b");
    expect(columnOf(order, "9")).toBeUndefined();
  });

  it("moves a card within its column, down and up", () => {
    expect(moveCard(order, "1", { column: "a", card: "3" }).a).toEqual(["2", "3", "1"]);
    expect(moveCard(order, "3", { column: "a", card: "1" }).a).toEqual(["3", "1", "2"]);
    expect(moveCard(order, "1", { column: "a" }).a).toEqual(["2", "3", "1"]);
  });

  it("moves a card to another column, before a card or at the end", () => {
    expect(moveCard(order, "2", { column: "b", card: "4" })).toEqual({ a: ["1", "3"], b: ["2", "4"], c: [] });
    expect(moveCard(order, "2", { column: "c" })).toEqual({ a: ["1", "3"], b: ["4"], c: ["2"] });
  });

  it("returns the same order when nothing moves", () => {
    expect(moveCard(order, "1", { column: "a", card: "1" })).toBe(order);
    expect(moveCard(order, "3", { column: "a" })).toBe(order);
    expect(moveCard(order, "9", { column: "a" })).toBe(order);
    expect(moveCard(order, "1", { column: "z" })).toBe(order);
  });

  it("places a card among siblings the column does not show", () => {
    const siblings = ["1", "hidden", "2", "3"];
    expect(siblingIndex(siblings, ["1", "new", "2"], "new")).toBe(1);
    expect(siblingIndex(siblings, ["new", "2"], "new")).toBe(2);
    expect(siblingIndex(siblings, ["2", "3", "1"], "1")).toBe(3);
    expect(siblingIndex(siblings, ["new"], "new")).toBe(4);
    expect(siblingIndex([], ["new"], "new")).toBe(0);
  });
});
