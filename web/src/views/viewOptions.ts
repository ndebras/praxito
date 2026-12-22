import { useState } from "react";
import type { Project, Task } from "../api/client";
import type { ViewStyle } from "../app/projects";
import type { TableSort } from "../table/columns";
import { dayLabel, shortDay, plainTitle } from "../tasks/format";

export type SortKey = "manual" | "date" | "deadline" | "priority" | "name" | "created" | "project";
export type GroupKey = "none" | "date" | "deadline" | "priority" | "project" | "label";

/** What the columns of a board stand for; a project board has its sections. */
export type BoardKey = "priority" | "date" | "label";

/** What the color of a calendar block stands for, and the period it shows. */
export type ColorKey = "priority" | "project" | "label";
export type CalendarSpan = "day" | "week" | "month";

/** Display settings of one view (VUE-06, VUE-07), kept in this browser. */
export type ViewOptions = {
  sort: SortKey;
  group: GroupKey;
  priority: number | null;
  label: string | null;
  showCompleted: boolean;
  /** List, board, table or calendar; projects and the Inbox keep it on the server instead. */
  layout: ViewStyle;
  /** Null: the view's own default. */
  board: BoardKey | null;
  /** Ids of the hidden columns of the board. */
  hidden: string[];
  color: ColorKey;
  span: CalendarSpan;
  /** The "To plan" panel next to the calendar; null until chosen: shown, except on phones. */
  planPanel: boolean | null;
  /** The appointments of the external agenda. */
  appointments: boolean;
  /** The column a table is sorted by; null: the order of the view. */
  tableSort: TableSort | null;
};

export const DEFAULT_OPTIONS: ViewOptions = { sort: "manual", group: "none", priority: null, label: null, showCompleted: false, layout: "list", board: null, hidden: [], color: "priority", span: "week", planPanel: null, appointments: true, tableSort: null };

export const SORT_LABELS: Record<SortKey, string> = {
  manual: "Manual",
  date: "Date",
  deadline: "Deadline",
  priority: "Priority",
  name: "Name",
  created: "Date added",
  project: "Project",
};

export const GROUP_LABELS: Record<GroupKey, string> = {
  none: "None",
  date: "Date",
  deadline: "Deadline",
  priority: "Priority",
  project: "Project",
  label: "Label",
};

export const BOARD_LABELS: Record<BoardKey, string> = { priority: "Priority", date: "Date", label: "Label" };

export const COLOR_LABELS: Record<ColorKey, string> = { priority: "Priority", project: "Project", label: "Label" };

const STORAGE_PREFIX = "praxis.view.";

function load(view: string, defaults: ViewOptions): ViewOptions {
  try {
    const saved = localStorage.getItem(STORAGE_PREFIX + view);
    return saved ? { ...defaults, ...(JSON.parse(saved) as Partial<ViewOptions>) } : defaults;
  } catch {
    return defaults;
  }
}

/** Keeps the options of a view whose name changes, such as a renamed label. */
export function moveViewOptions(from: string, to: string) {
  try {
    const saved = localStorage.getItem(STORAGE_PREFIX + from);
    if (saved === null || from === to) return;
    localStorage.setItem(STORAGE_PREFIX + to, saved);
    localStorage.removeItem(STORAGE_PREFIX + from);
  } catch {
    // Private browsing: nothing is remembered.
  }
}

/** The options of `view`, remembered per view in localStorage. */
export function useViewOptions(view: string, defaults: ViewOptions = DEFAULT_OPTIONS): [ViewOptions, (change: Partial<ViewOptions>) => void] {
  const [options, setOptions] = useState(() => load(view, defaults));
  const [seen, setSeen] = useState(view);
  if (seen !== view) {
    setSeen(view);
    setOptions(load(view, defaults));
  }
  const update = (change: Partial<ViewOptions>) => {
    const next = { ...options, ...change };
    setOptions(next);
    try {
      localStorage.setItem(STORAGE_PREFIX + view, JSON.stringify(next));
    } catch {
      // Private browsing: the settings last for the session only.
    }
  };
  return [options, update];
}

/** True when the options keep the manual order and every task (drag and drop allowed). */
export function isManual(options: ViewOptions): boolean {
  return options.sort === "manual" && options.group === "none" && options.priority === null && options.label === null;
}

export function filterTasks(tasks: Task[], options: ViewOptions): Task[] {
  return tasks.filter(
    (t) =>
      (options.priority === null || t.priority === options.priority) &&
      (options.label === null || t.labels.includes(options.label)) &&
      (options.showCompleted || !t.is_completed),
  );
}

const LAST = "9999-12-31";

function compare(a: Task, b: Task, sort: SortKey, projects: Map<string, Project>): number {
  switch (sort) {
    case "date":
      return `${a.due_date ?? LAST} ${a.due_time ?? "99"}`.localeCompare(`${b.due_date ?? LAST} ${b.due_time ?? "99"}`) || a.priority - b.priority;
    case "deadline":
      return (a.deadline_date ?? LAST).localeCompare(b.deadline_date ?? LAST);
    case "priority":
      return a.priority - b.priority;
    case "name":
      return plainTitle(a.content).localeCompare(plainTitle(b.content), undefined, { sensitivity: "base" });
    case "created":
      return b.created_at.localeCompare(a.created_at);
    case "project":
      return (projects.get(a.project_id)?.name ?? "").localeCompare(projects.get(b.project_id)?.name ?? "");
    case "manual":
      return a.child_order - b.child_order;
  }
}

/** Sorted copy; ties keep the order the API gave (manual or smart sort). */
export function sortTasks(tasks: Task[], sort: SortKey, projects: Map<string, Project> = new Map()): Task[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => compare(a.task, b.task, sort, projects) || a.index - b.index)
    .map(({ task }) => task);
}

/** "Mon 21 Dec · Today", "Tue 22 Dec · Tomorrow", else "Wed 23 Dec". */
export function dayHeading(iso: string, today: string): string {
  const relative = dayLabel(iso, today);
  return relative === "Today" || relative === "Tomorrow" ? `${shortDay(iso)} · ${relative}` : shortDay(iso, iso.slice(0, 4) !== today.slice(0, 4));
}

export type TaskGroup = { key: string; title: string; tasks: Task[] };

function groupOf(task: Task, group: GroupKey, today: string, projects: Map<string, Project>): [string, string][] {
  switch (group) {
    case "date":
      if (!task.due_date) return [["~", "No date"]];
      return task.due_date < today ? [["0", "Overdue"]] : [[task.due_date, dayHeading(task.due_date, today)]];
    case "deadline":
      return task.deadline_date ? [[task.deadline_date, `Deadline ${dayLabel(task.deadline_date, today)}`]] : [["~", "No deadline"]];
    case "priority":
      return [[String(task.priority), task.priority === 4 ? "Priority 4 (none)" : `Priority ${task.priority}`]];
    case "project": {
      const project = projects.get(task.project_id);
      return [[`${project?.is_inbox ? "0" : "1"}${project?.name ?? ""}`, project?.is_inbox ? "Inbox" : (project?.name ?? "Unknown project")]];
    }
    case "label":
      return task.labels.length ? task.labels.map((l) => [l.toLowerCase(), `@${l}`] as [string, string]) : [["~", "No label"]];
    case "none":
      return [["", ""]];
  }
}

/** Groups in a natural order (dates ascending, P1 first…); a task with two labels shows twice. */
export function groupTasks(tasks: Task[], group: GroupKey, today: string, projects: Map<string, Project> = new Map()): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  for (const task of tasks) {
    for (const [key, title] of groupOf(task, group, today, projects)) {
      const found = groups.get(key) ?? { key, title, tasks: [] };
      found.tasks.push(task);
      groups.set(key, found);
    }
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
