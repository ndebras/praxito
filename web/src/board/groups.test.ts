import { describe, expect, it } from "vitest";
import type { Task } from "../api/client";
import { task as fake } from "../test/fakeApi";
import { boardCards, columnsOf, dropPatch, groupColumns, weekFrom } from "./groups";

const task = (fields: Record<string, unknown>) => fake(fields) as unknown as Task;
const today = "2026-12-21";
const context = { today, labels: ["home", "phone"], days: weekFrom(today) };
const ids = (tasks: Task[], key: "priority" | "date" | "label", over = {}) => groupColumns(key, tasks, { ...context, ...over }).map((c) => c.id);

describe("board groups", () => {
  it("has a column per priority, per label, and per day of the week ahead", () => {
    expect(ids([], "priority")).toEqual(["1", "2", "3", "none"]);
    expect(ids([], "label")).toEqual(["label:home", "label:phone", "none"]);
    expect(ids([], "date")).toEqual([...weekFrom(today), "none"]);
    expect(weekFrom(today).at(-1)).toBe("2026-12-27");
  });

  it("shows overdue and later only when a task is there, and no card can be dropped in them", () => {
    const columns = groupColumns("date", [task({ due_date: "2026-12-01" }), task({ due_date: "2027-03-01" })], context);
    expect(columns[0]).toMatchObject({ id: "overdue", noDrop: true });
    expect(columns.at(-2)).toMatchObject({ id: "later", noDrop: true });
    expect(ids([], "date", { days: [today] })).toEqual([today]);
  });

  it("puts a task in the column of each of its labels", () => {
    expect(columnsOf(task({ labels: ["home", "phone"] }), "label", context)).toEqual(["label:home", "label:phone"]);
    expect(columnsOf(task({}), "label", context)).toEqual(["none"]);
  });

  it("changes the field of the board on a drop", () => {
    expect(dropPatch(task({}), "priority", "none", "2")).toEqual({ priority: 2 });
    expect(dropPatch(task({ priority: 1 }), "priority", "1", "none")).toEqual({ priority: 4 });
    expect(dropPatch(task({}), "date", "none", today)).toEqual({ due_date: today });
    expect(dropPatch(task({ due_date: today }), "date", today, "none")).toMatchObject({ due_date: null, due_time: null });
    const both = task({ labels: ["home", "errand"] });
    expect(dropPatch(both, "label", "label:home", "label:phone")).toEqual({ labels: ["errand", "phone"] });
    expect(dropPatch(both, "label", "label:home", "label:errand")).toEqual({ labels: ["errand"] });
    expect(dropPatch(both, "label", null, "label:home")).toEqual({ labels: ["errand", "home"] });
    expect(dropPatch(both, "label", "label:home", "none")).toEqual({ labels: [] });
  });

  it("keeps sub-tasks in their parent's card unless they belong to another column", () => {
    const parent = task({ id: "P", due_date: today });
    const same = task({ id: "S", parent_id: "P", due_date: today });
    const undated = task({ id: "U", parent_id: "P" });
    const other = task({ id: "O", parent_id: "P", due_date: "2026-12-23" });
    const orphan = task({ id: "X", parent_id: "gone" });
    expect(boardCards([parent, same, undated, other, orphan], "date", context).map((t) => t.id)).toEqual(["P", "O", "X"]);
  });
});
