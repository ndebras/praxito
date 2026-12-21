import type { Task } from "../api/client";
import { addDays, shortDay } from "../tasks/format";
import { dayHeading, type BoardKey } from "../views/viewOptions";

export type GroupColumn = { id: string; title: string; noDrop?: boolean; canHide?: boolean };

/** The column of the tasks without a date, a label or (P4) a priority. */
export const NONE = "none";
const OVERDUE = "overdue";
const LATER = "later";

/** The days of a board by date when the view has none of its own: a week. */
export function weekFrom(today: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(today, i));
}

/** `labels`: every label, in order. `days`: the days with a column of their own. */
export type GroupContext = { today: string; labels: string[]; days: string[] };

export function groupColumns(key: BoardKey, tasks: Task[], { today, labels, days }: GroupContext): GroupColumn[] {
  switch (key) {
    case "priority":
      return [1, 2, 3, 4].map((p) => ({ id: p === 4 ? NONE : String(p), title: p === 4 ? "Priority 4 (none)" : `Priority ${p}`, canHide: true }));
    case "label":
      return [...labels.map((label) => ({ id: `label:${label}`, title: `@${label}`, canHide: true })), { id: NONE, title: "No label", canHide: true }];
    case "date": {
      const used = new Set(tasks.flatMap((t) => columnsOf(t, key, { today, labels, days })));
      return [
        ...(used.has(OVERDUE) ? [{ id: OVERDUE, title: "Overdue", noDrop: true, canHide: true }] : []),
        ...days.map((day) => ({ id: day, title: day < today ? shortDay(day) : dayHeading(day, today) })),
        // "Later" is no date: cards can only leave it.
        ...(used.has(LATER) ? [{ id: LATER, title: "Later", noDrop: true, canHide: true }] : []),
        ...(used.has(NONE) || days.length > 1 ? [{ id: NONE, title: "No date", canHide: true }] : []),
      ];
    }
  }
}

/** The columns a task belongs to: one, or one per label. */
export function columnsOf(task: Task, key: BoardKey, { today, days }: GroupContext): string[] {
  switch (key) {
    case "priority":
      return [task.priority === 4 ? NONE : String(task.priority)];
    case "label":
      return task.labels.length ? task.labels.map((label) => `label:${label}`) : [NONE];
    case "date":
      if (!task.due_date) return [NONE];
      if (days.includes(task.due_date)) return [task.due_date];
      return [task.due_date < today ? OVERDUE : LATER];
  }
}

/** What to change on a task dragged from one column to another. */
export function dropPatch(task: Task, key: BoardKey, from: string | null, to: string): Partial<Task> {
  switch (key) {
    case "priority":
      return { priority: to === NONE ? 4 : Number(to) };
    case "label": {
      if (to === NONE) return { labels: [] };
      const label = to.slice("label:".length);
      return { labels: [...task.labels.filter((l) => `label:${l}` !== from && l !== label), label] };
    }
    case "date":
      return to === NONE ? { due_date: null, due_time: null, recurrence_rule: null } : { due_date: to };
  }
}

/**
 * Sub-tasks stay in the card of a parent the board shows, unless they have a date, a
 * label or a priority of their own that puts them in another column.
 */
export function boardCards(tasks: Task[], key: BoardKey, context: GroupContext): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.filter((task) => {
    const parent = task.parent_id ? byId.get(task.parent_id) : undefined;
    if (!parent) return true;
    const theirs = columnsOf(parent, key, context);
    return !columnsOf(task, key, context).every((c) => c === NONE || theirs.includes(c));
  });
}
