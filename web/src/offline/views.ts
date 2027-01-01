/**
 * The views of the server (api/src/praxis/domain/views.py), computed from the copy on the device.
 * `views.fixture.json`, written by the tests of the API, checks that both say the same.
 */
import type { Project, Section, Task } from "../api/client";
import type { components } from "../api/schema";
import { zonedInstant } from "../reminders/moments";
import { addDays, localMoment } from "../tasks/format";
import type { copy } from "./copy";

type Data = (typeof copy)["data"];
type Schemas = components["schemas"];

const LATE = "9999-12-31";
/** Instants compare as texts once their seconds have the same shape. */
const instant = (iso: string) => iso.replace(/(Z|[+-]00:00)$/, "");

function compare(a: (string | number | boolean)[], b: (string | number | boolean)[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

const sorted = <T>(items: Iterable<T>, key: (item: T) => (string | number | boolean)[]) =>
  [...items]
    .map((item) => ({ item, key: key(item) }))
    .sort((a, b) => compare(a.key, b.key))
    .map(({ item }) => item);

/** The day and time of a task in the user's zone; a time without a zone of its own is there already. */
function localDue(task: Task, zone: string): [string | null, string | null] {
  if (!task.due_date || !task.due_time || !task.due_timezone || task.due_timezone === zone) return [task.due_date, task.due_time];
  const { day, time } = localMoment(zonedInstant(`${task.due_date}T${task.due_time.slice(0, 5)}`, task.due_timezone), zone);
  return [day, `${time}:00`];
}

/** Date and time, then priority, deadline, manual order and creation (VUE-05). */
const smart = (tasks: Iterable<Task>, zone: string) =>
  sorted(tasks, (t) => {
    const [day, at] = localDue(t, zone);
    return [day ?? LATE, at === null, at ?? "", t.priority, t.deadline_date ?? LATE, t.child_order, instant(t.created_at), t.id];
  });

/** The order given by hand. */
export const manual = (tasks: Iterable<Task>) => sorted(tasks, (t) => [t.child_order, instant(t.created_at), t.id]);

const openTasks = (data: Data) => [...data.task.values()].filter((t) => !t.is_completed);

/** The tasks, then the open sub-tasks without a date of any of them, at any depth. */
function withUndatedSubtasks(data: Data, found: Task[]): Task[] {
  const result = [...found];
  const seen = new Set(found.map((t) => t.id));
  let parents = new Set(seen);
  while (parents.size > 0) {
    const level = parents;
    const children = manual(openTasks(data).filter((t) => t.parent_id && level.has(t.parent_id) && !t.due_date && !seen.has(t.id)));
    for (const child of children) seen.add(child.id);
    result.push(...children);
    parents = new Set(children.map((t) => t.id));
  }
  return result;
}

export const projects = (data: Data, archived: boolean): Project[] =>
  sorted([...data.project.values()].filter((p) => archived || !p.is_archived), (p) => [p.child_order, p.id]);

export const sections = (data: Data, projectId: string | null, archived: boolean): Section[] =>
  sorted([...data.section.values()].filter((s) => (!projectId || s.project_id === projectId) && (archived || !s.is_archived)), (s) => [s.section_order, s.id]);

export const labels = (data: Data) => sorted(data.label.values(), (l) => [l.item_order, l.id]);

export const filters = (data: Data) => sorted(data.filter.values(), (f) => [f.item_order, f.id]);

export const comments = (data: Data, on: { task?: string; project?: string }) =>
  sorted([...data.comment.values()].filter((c) => (on.task ? c.task_id === on.task : c.project_id === on.project && !c.task_id)), (c) => [instant(c.created_at), c.id]);

/** Open tasks of a project in manual order, without those of its archived sections. */
export const projectTasks = (data: Data, projectId: string): Task[] =>
  manual(openTasks(data).filter((t) => t.project_id === projectId && !(t.section_id && data.section.get(t.section_id)?.is_archived)));

/** Overdue tasks, then those of the day. */
export function today(data: Data, zone: string, day: string): Schemas["TodayOut"] {
  const due = smart(openTasks(data).filter((t) => (localDue(t, zone)[0] ?? LATE) <= day), zone);
  const isLate = (t: Task) => (localDue(t, zone)[0] ?? day) < day;
  return {
    day,
    overdue: withUndatedSubtasks(data, due.filter(isLate)),
    today: withUndatedSubtasks(data, due.filter((t) => !isLate(t))),
    completed: [],
  };
}

export function upcoming(data: Data, zone: string, now: string, start: string, days: number): Schemas["UpcomingOut"] {
  const all = smart(openTasks(data).filter((t) => t.due_date), zone);
  const on = (test: (day: string) => boolean) => withUndatedSubtasks(data, all.filter((t) => test(localDue(t, zone)[0] ?? LATE)));
  return {
    start,
    overdue: start <= now ? on((day) => day < start) : [],
    days: Array.from({ length: days }, (_, n) => addDays(start, n)).map((day) => ({ day, tasks: on((d) => d === day) })),
  };
}

/** The open tasks with a label, or null when no label has this name. */
export function labelled(data: Data, zone: string, name: string): Task[] | null {
  const label = [...data.label.values()].find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
  return label ? smart(openTasks(data).filter((t) => t.labels.includes(label.name)), zone) : null;
}

/** The words of a text as the search reads them: no accents, no case. */
const words = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Open tasks holding every word, as the start of a word: the one with this reference, then titles,
 * descriptions and comments. The server orders them by relevance, which needs its index.
 */
export function search(data: Data, zone: string, text: string): Task[] {
  const wanted = words(text);
  if (wanted.length === 0) return [];
  const holds = (...texts: string[]) => {
    const found = texts.flatMap(words);
    return wanted.every((word) => found.some((w) => w.startsWith(word)));
  };
  const ref = /^\s*t-?(\d{1,9})\s*$/i.exec(text)?.[1];
  const commented = new Set([...data.comment.values()].filter((c) => c.task_id && holds(c.content)).map((c) => c.task_id));
  const rank = (t: Task) => (ref && t.ref === `T-${Number(ref)}` ? 0 : holds(t.content) ? 1 : holds(t.content, t.description) ? 2 : commented.has(t.id) ? 3 : 4);
  const all = smart(openTasks(data), zone).map((task) => ({ task, rank: rank(task) }));
  return [0, 1, 2, 3].flatMap((n) => all.filter((found) => found.rank === n).map((found) => found.task)).slice(0, 50);
}
