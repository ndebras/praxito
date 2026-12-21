import { describe, expect, it } from "vitest";
import { task } from "../test/fakeApi";
import type { Task } from "../api/client";
import { dayLabel, deadlineState, dueLabel, durationLabel, isOverdue, isoToday, priorityColor, quickDates, shortDay } from "./format";
import { taskTree } from "./useTasks";

const t = (fields: Record<string, unknown>) => task(fields) as Task;

describe("format", () => {
  it("reads today in the user's zone", () => {
    const now = new Date("2026-12-21T23:30:00Z");
    expect(isoToday("Europe/Brussels", now)).toBe("2026-12-22");
    expect(isoToday("UTC", now)).toBe("2026-12-21");
  });

  it("names days relative to today, day before month", () => {
    expect(dayLabel("2026-12-21", "2026-12-21")).toBe("Today");
    expect(dayLabel("2026-12-22", "2026-12-21")).toBe("Tomorrow");
    expect(dayLabel("2026-12-20", "2026-12-21")).toBe("Yesterday");
    expect(dayLabel("2026-12-28", "2026-12-21")).toBe("Mon 28 Dec");
    expect(dayLabel("2027-01-04", "2026-12-31")).toBe("Mon 4 Jan 2027");
    expect(shortDay("2027-01-04")).toBe("Mon 4 Jan");
  });

  it("shows due dates with a 24-hour time", () => {
    expect(dueLabel(t({ due_date: "2026-12-22", due_time: "15:00:00" }), "2026-12-21")).toBe("Tomorrow 15:00");
    expect(dueLabel(t({ due_date: "2026-12-21" }), "2026-12-21")).toBe("Today");
    expect(dueLabel(t({}), "2026-12-21")).toBeNull();
    expect(isOverdue(t({ due_date: "2026-12-20" }), "2026-12-21")).toBe(true);
    expect(isOverdue(t({ due_date: "2026-12-21" }), "2026-12-21")).toBe(false);
  });

  it("colors priorities", () => {
    expect(priorityColor(1)).toBe("error.main");
    expect(priorityColor(4)).toBe("text.secondary");
    expect(priorityColor(9)).toBe("text.secondary");
  });

  it("nests sub-tasks under their parent", () => {
    const tree = taskTree([
      t({ id: "A" }),
      t({ id: "A1", parent_id: "A" }),
      t({ id: "B" }),
      t({ id: "A1a", parent_id: "A1" }),
      t({ id: "X", parent_id: "ELSEWHERE" }),
    ]);
    expect(tree.map((n) => `${n.id}:${n.depth}`)).toEqual(["A:0", "A1:1", "A1a:2", "B:0", "X:0"]);
  });
});

describe("planning helpers", () => {
  it("flags deadlines past or within two days", () => {
    const at = (deadline_date: string | null) => deadlineState({ deadline_date } as Task, "2026-12-21");
    expect([at(null), at("2026-12-20"), at("2026-12-23"), at("2026-12-24")]).toEqual([null, "past", "soon", null]);
  });

  it("formats durations", () => {
    expect([durationLabel(45), durationLabel(60), durationLabel(90)]).toEqual(["45 min", "1 h", "1 h 30"]);
  });

  it("finds this weekend and next week from any day", () => {
    // Monday 21 December 2026.
    expect(quickDates("2026-12-21").map((d) => d.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-26", "2026-12-28"]);
    // Sunday: the weekend is today, next week is tomorrow.
    expect(quickDates("2026-12-27").map((d) => d.date)).toEqual(["2026-12-27", "2026-12-28", "2026-12-27", "2026-12-28"]);
  });
});
