/**
 * What a change made offline does to the tasks on the device, until the server says what came
 * of it (docs/offline.md). Mirrors api/src/praxis/domain/tasks.py for what is shown meanwhile.
 */
import type { Task } from "../api/client";
import type { Objects } from "./copy";
import { manual } from "./views";

type Comment = Objects["comment"];

/** The fields a change can carry: `TaskPatch` of the API, which refuses any other. */
const FIELDS = [
  "content",
  "description",
  "project_id",
  "section_id",
  "parent_id",
  "priority",
  "due_date",
  "due_time",
  "due_timezone",
  "recurrence_text",
  "recurrence_rule",
  "recurrence_from_completion",
  "recurrence_until",
  "deadline_date",
  "duration_minutes",
  "auto_reminder",
  "labels",
  "child_order",
] as const;
export type Fields = Partial<Pick<Task, (typeof FIELDS)[number]>>;

/** One change, as `POST /api/v1/offline/changes` takes it (`OfflineChangeIn`). */
export type Change = {
  id: string;
  at: string;
  kind: "quick_add" | "update" | "move" | "complete" | "reopen" | "delete" | "restore" | "comment" | "edit_comment" | "delete_comment" | "restore_comment";
  task_id?: string;
  comment_id?: string;
  changes?: Fields;
  task?: Fields;
  add_labels?: string[];
  remove_labels?: string[];
  after_id?: string | null;
  occurrence?: string;
  reset_subtasks?: boolean;
  content?: string;
  /** Sentences of quick add, read by the server as on the day they were written. */
  lines?: { text: string; indent: number }[];
  today?: string;
  parse_dates?: boolean;
  ignored?: [number, number][];
};

/** A task or a comment that left the lists, and the change that took it away. */
type Gone<T> = { item: T; by: Change };
export type State = {
  project: ReadonlyMap<string, Objects["project"]>;
  section: ReadonlyMap<string, Objects["section"]>;
  task: Map<string, Task>;
  comment: Map<string, Comment>;
  goneTasks: Map<string, Gone<Task>>;
  goneComments: Map<string, Gone<Comment>>;
};

export const fieldsOf = (task: Task): Fields => Object.fromEntries(FIELDS.map((key) => [key, task[key]]));

/** Whether both are the same task to the user, but for the numbers that come from others. */
export function sameTask(a: Task | undefined, b: Task | undefined): boolean {
  return a !== undefined && b !== undefined && JSON.stringify(fieldsOf(a)) === JSON.stringify(fieldsOf(b));
}

/** The task and its sub-tasks at any depth, parents first. */
function family(state: State, id: string): Task[] {
  const root = state.task.get(id);
  const found = root ? [root] : [];
  for (const parent of found) for (const task of state.task.values()) if (task.parent_id === parent.id) found.push(task);
  return found;
}

/** Corrects the number of sub-tasks shown on a parent. */
function count(state: State, parentId: string | null, completed: number, total: number): void {
  const parent = parentId ? state.task.get(parentId) : undefined;
  if (!parent) return;
  const now = { completed: (parent.subtasks?.completed ?? 0) + completed, total: (parent.subtasks?.total ?? 0) + total };
  state.task.set(parent.id, { ...parent, subtasks: now.total > 0 ? now : null });
}

const labelled = (labels: string[], add: string[], remove: string[]): string[] => {
  const names = new Map(labels.map((name) => [name.toLowerCase(), name]));
  for (const name of add) if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  for (const name of remove) names.delete(name.toLowerCase());
  return [...names.values()];
};

/** The fields once those that go together follow. */
function complement(state: State, task: Task, changes: Fields): Fields {
  const next = { ...changes };
  if (next.project_id === null) next.project_id = [...state.project.values()].find((p) => p.is_inbox)?.id ?? task.project_id;
  const moved = next.project_id !== undefined && next.project_id !== task.project_id;
  if (next.section_id) next.project_id = state.section.get(next.section_id)?.project_id ?? next.project_id ?? task.project_id;
  else if (moved) next.section_id = null;
  const parent = next.parent_id ? state.task.get(next.parent_id) : undefined;
  if (parent) Object.assign(next, { project_id: parent.project_id, section_id: parent.section_id });
  else if (next.project_id !== undefined && next.project_id !== task.project_id && next.parent_id === undefined) next.parent_id = null;
  if (next.due_time) next.due_time = next.due_time.length === 5 ? `${next.due_time}:00` : next.due_time;
  if (next.due_time === null) next.due_timezone = null;
  if (next.recurrence_rule === null) Object.assign(next, { recurrence_text: null, recurrence_from_completion: false, recurrence_until: null });
  return next;
}

function update(state: State, change: Change): void {
  const id = change.task_id ?? "";
  const gone = state.goneTasks.get(id);
  const task = state.task.get(id) ?? gone?.item;
  if (!task) return;
  const labels = labelled(task.labels, change.add_labels ?? [], change.remove_labels ?? []);
  const next: Task = { ...task, ...complement(state, task, change.changes ?? {}), labels };
  if (!state.task.has(id)) return void (gone!.item = next);
  if (next.parent_id !== task.parent_id) {
    count(state, task.parent_id, 0, -1);
    count(state, next.parent_id, 0, 1);
    next.parent_content = next.parent_id ? state.task.get(next.parent_id)?.content : null;
  }
  state.task.set(id, next);
  for (const child of family(state, id).slice(1)) {
    const parent_content = child.parent_id === id ? next.content : child.parent_content;
    state.task.set(child.id, { ...child, project_id: next.project_id, section_id: next.section_id, parent_content });
  }
}

/** The open tasks beside this one, in order. */
export const siblingsOf = (state: Pick<State, "task">, task: Task): Task[] =>
  manual([...state.task.values()].filter((t) => t.id !== task.id && t.project_id === task.project_id && t.section_id === task.section_id && t.parent_id === task.parent_id));

function reorder(state: State, id: string, afterId: string | null): void {
  const task = state.task.get(id);
  if (!task) return;
  const beside = siblingsOf(state, task);
  const after = beside.findIndex((t) => t.id === afterId);
  beside.splice(afterId === null ? 0 : after < 0 ? beside.length : after + 1, 0, task);
  beside.forEach((t, child_order) => t.child_order === child_order || state.task.set(t.id, { ...t, child_order }));
}

/** Takes the task and its sub-tasks out of the lists: completed, deleted or moved to its next date. */
function leave(state: State, change: Change): void {
  const tasks = family(state, change.task_id ?? "");
  if (tasks.length === 0) return;
  for (const item of tasks) {
    state.task.delete(item.id);
    state.goneTasks.set(item.id, { item, by: change });
  }
  // The next date of a recurring task comes from the server; its parent still has it to do.
  if (change.kind === "delete") count(state, tasks[0].parent_id, 0, -1);
  else if (!change.occurrence) count(state, tasks[0].parent_id, 1, 0);
}

function comeBack(state: State, change: Change): void {
  const gone = state.goneTasks.get(change.task_id ?? "");
  if (!gone) return;
  const back = [gone.item];
  if (change.kind === "restore") {
    for (const other of state.goneTasks.values()) if (other !== gone && other.by === gone.by) back.push(other.item);
  } else {
    // Its parents open again too, so that it shows up.
    for (let parent = state.goneTasks.get(gone.item.parent_id ?? ""); parent; parent = state.goneTasks.get(parent.item.parent_id ?? "")) back.push(parent.item);
  }
  for (const task of back) {
    state.goneTasks.delete(task.id);
    state.task.set(task.id, task);
  }
  if (change.kind === "restore") count(state, gone.item.parent_id, 0, 1);
  else if (!gone.by.occurrence && gone.by.task_id === gone.item.id) count(state, gone.item.parent_id, -1, 0);
}

const counted = (state: State, taskId: string | null, by: number) => {
  const task = taskId ? state.task.get(taskId) : undefined;
  if (task) state.task.set(task.id, { ...task, comment_count: task.comment_count + by });
};

function changeComment(state: State, change: Change): void {
  const id = change.comment_id ?? "";
  const known = state.comment.get(id);
  if (change.kind === "comment") {
    if (known) return;
    const { at, content = "", task_id = null } = change;
    state.comment.set(id, { id, task_id, project_id: null, content, created_at: at, updated_at: at, attachments: [] });
    counted(state, task_id, 1);
  } else if (change.kind === "edit_comment") {
    if (known) state.comment.set(id, { ...known, content: change.content ?? "", updated_at: change.at });
  } else if (change.kind === "delete_comment") {
    if (!known) return;
    state.comment.delete(id);
    state.goneComments.set(id, { item: known, by: change });
    counted(state, known.task_id, -1);
  } else {
    const gone = state.goneComments.get(id);
    if (!gone) return;
    state.goneComments.delete(id);
    state.comment.set(id, gone.item);
    counted(state, gone.item.task_id, 1);
  }
}

/** Applies a change to what is shown. What it says of a task that is not there is nothing. */
export function effect(state: State, change: Change): void {
  switch (change.kind) {
    case "quick_add":
      return; // it waits apart, until it is understood
    case "update":
      return update(state, change);
    case "move":
      update(state, change);
      return reorder(state, change.task_id ?? "", change.after_id ?? null);
    case "complete":
    case "delete":
      return leave(state, change);
    case "reopen":
    case "restore":
      return comeBack(state, change);
    default:
      return changeComment(state, change);
  }
}
