import { describe, expect, it } from "vitest";
import type { Project, Task } from "../api/client";
import { project, task } from "../test/fakeApi";
import { filterTasks, groupTasks, isManual, sortTasks, DEFAULT_OPTIONS } from "./viewOptions";

const t = (fields: Record<string, unknown>) => task(fields) as unknown as Task;
const tasks = [
  t({ id: "a", content: "beta", priority: 3, due_date: "2026-12-23", labels: ["home", "call"], project_id: "H", created_at: "2026-12-01T00:00:00Z" }),
  t({ id: "b", content: "Alpha", priority: 1, due_date: "2026-12-20", deadline_date: "2026-12-30", project_id: "INBOX", created_at: "2026-12-03T00:00:00Z" }),
  t({ id: "c", content: "gamma", priority: 4, labels: ["call"], is_completed: true, project_id: "H", created_at: "2026-12-02T00:00:00Z" }),
];
const projects = new Map<string, Project>([
  ["H", project({ id: "H", name: "Home" }) as unknown as Project],
  ["INBOX", project({ id: "INBOX", name: "Inbox", is_inbox: true }) as unknown as Project],
]);
const ids = (list: Task[]) => list.map((x) => x.id);

describe("view options", () => {
  it("sorts by each key", () => {
    expect(ids(sortTasks(tasks, "name"))).toEqual(["b", "a", "c"]);
    expect(ids(sortTasks(tasks, "date"))).toEqual(["b", "a", "c"]);
    expect(ids(sortTasks(tasks, "priority"))).toEqual(["b", "a", "c"]);
    expect(ids(sortTasks(tasks, "deadline"))).toEqual(["b", "a", "c"]);
    expect(ids(sortTasks(tasks, "created"))).toEqual(["b", "c", "a"]);
    expect(ids(sortTasks(tasks, "project", projects))).toEqual(["a", "c", "b"]);
    expect(ids(sortTasks(tasks, "manual"))).toEqual(["a", "b", "c"]);
  });

  it("filters by priority, label and completion", () => {
    expect(ids(filterTasks(tasks, DEFAULT_OPTIONS))).toEqual(["a", "b"]);
    expect(ids(filterTasks(tasks, { ...DEFAULT_OPTIONS, label: "call", showCompleted: true }))).toEqual(["a", "c"]);
    expect(ids(filterTasks(tasks, { ...DEFAULT_OPTIONS, priority: 1 }))).toEqual(["b"]);
    expect(isManual(DEFAULT_OPTIONS)).toBe(true);
    expect(isManual({ ...DEFAULT_OPTIONS, label: "x" })).toBe(false);
  });

  it("groups by date, deadline, priority, project and label", () => {
    const titles = (group: Parameters<typeof groupTasks>[1]) =>
      groupTasks(tasks, group, "2026-12-21", projects).map((g) => `${g.title}:${ids(g.tasks).join("")}`);
    expect(titles("date")).toEqual(["Overdue:b", "Wed 23 Dec:a", "No date:c"]);
    expect(titles("deadline")).toEqual(["Deadline Wed 30 Dec:b", "No deadline:ac"]);
    expect(titles("priority")).toEqual(["Priority 1:b", "Priority 3:a", "Priority 4 (none):c"]);
    expect(titles("project")).toEqual(["Inbox:b", "Home:ac"]);
    expect(titles("label")).toEqual(["@call:ac", "@home:a", "No label:b"]);
    expect(titles("none")).toEqual([":abc"]);
  });
});
