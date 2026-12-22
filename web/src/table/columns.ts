import type { Project, Task } from "../api/client";
import { plainTitle } from "../tasks/format";

export type Column = "name" | "date" | "deadline" | "priority" | "project" | "labels";
export type TableSort = { by: Column; descending: boolean };

export const COLUMN_LABELS: Record<Column, string> = {
  name: "Task",
  date: "Date",
  deadline: "Deadline",
  priority: "Priority",
  project: "Project",
  labels: "Labels",
};

export const projectName = (project?: Project) => (project?.is_inbox ? "Inbox" : (project?.name ?? ""));

/** What a column sorts on; null when the task has nothing there. */
function valueOf(task: Task, by: Column, projects: Map<string, Project>): string | null {
  switch (by) {
    case "name":
      return plainTitle(task.content);
    case "date":
      // Within a day, tasks without a time come after the others.
      return task.due_date && `${task.due_date} ${task.due_time ?? "99"}`;
    case "deadline":
      return task.deadline_date;
    case "priority":
      return String(task.priority);
    case "project":
      return projectName(projects.get(task.project_id)) || null;
    case "labels":
      return task.labels.length ? [...task.labels].sort().join(" ") : null;
  }
}

/** Sorted copy; empty cells stay last either way, and ties keep the order of the view. */
export function sortRows(tasks: Task[], sort: TableSort | null, projects: Map<string, Project>): Task[] {
  if (!sort) return tasks;
  const way = sort.descending ? -1 : 1;
  return tasks
    .map((task) => ({ task, value: valueOf(task, sort.by, projects) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return Number(a.value === null) - Number(b.value === null);
      return way * a.value.localeCompare(b.value, undefined, { sensitivity: "base", numeric: sort.by === "name" });
    })
    .map(({ task }) => task);
}

/** A click on a header: ascending, then descending, then the order of the view again. */
export function nextSort(sort: TableSort | null, by: Column): TableSort | null {
  if (sort?.by !== by) return { by, descending: false };
  return sort.descending ? null : { by, descending: true };
}
