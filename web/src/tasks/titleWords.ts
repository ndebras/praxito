import { api, unwrap, type QuickAddPreview, type Task } from "../api/client";
import type { Span } from "./Highlighted";

export type TitleChange = Partial<Omit<Task, "labels">> & { labels?: string[] };
/** `reminders`: to add, in minutes before the task's time; `untimed`: those that lack one. */
export type TitleReading = { tokens: QuickAddPreview["tokens"]; change: TitleChange; reminders: number[]; untimed: string[] };

/** The part of `after` that was typed, as [start, end), in characters as the API counts them. */
export function typedPart(before: string, after: string): Span {
  const [old, now] = [Array.from(before), Array.from(after)];
  const shortest = Math.min(old.length, now.length);
  let start = 0;
  while (start < shortest && old[start] === now[start]) start++;
  let same = 0;
  while (same < shortest - start && old[old.length - 1 - same] === now[now.length - 1 - same]) same++;
  return [start, now.length - same];
}

const parse = (task: Task, text: string, ignored: Span[]) =>
  unwrap(api.POST("/api/v1/quick-add/parse", { body: { text, parse_dates: true, ignored, project_id: task.project_id, due_time: task.due_time } }));

/** What the elements found in the title change in the task; the others keep their value. */
function changeOf(task: Task, found: QuickAddPreview): TitleChange {
  const kinds = new Set(found.tokens.map((t) => t.kind));
  const change: TitleChange = { content: found.content };
  if (found.recurrence_rule) {
    change.recurrence_text = found.recurrence_text;
    change.recurrence_rule = found.recurrence_rule;
    change.recurrence_from_completion = found.recurrence_from_completion;
    change.recurrence_until = found.recurrence_until;
    change.due_date = found.due_date;
  } else if (kinds.has("date")) change.due_date = found.due_date;
  else if (kinds.has("time")) change.due_date = task.due_date ?? found.due_date;
  // "tomorrow" alone keeps the time of the task.
  if (found.due_time) change.due_time = found.due_time;
  if (found.priority) change.priority = found.priority;
  if (found.deadline_date) change.deadline_date = found.deadline_date;
  if (found.duration_minutes) change.duration_minutes = found.duration_minutes;
  if (found.project_id && found.project_id !== task.project_id) change.project_id = found.project_id;
  if (found.section_id) change.section_id = found.section_id;
  if (found.labels.length > 0) change.labels = [...new Set([...task.labels, ...found.labels])];
  return change;
}

/** The title and nothing else. */
export const asTyped = (title: string): TitleReading => ({ tokens: [], change: { content: title }, reminders: [], untimed: [] });

/**
 * Reads a changed title as quick add does: "Buy milk" become "Buy milk tomorrow" is due
 * tomorrow. Only what was just typed counts: a word that was already in the title stays
 * there, as do the `kept` pieces.
 */
export async function readTitle(task: Task, title: string, kept: Span[] = []): Promise<TitleReading> {
  const [start, end] = typedPart(task.content, title);
  const ignored = [...kept];
  // An element left in the title can uncover another one: a few rounds are enough.
  for (let round = 0; round < 5; round++) {
    const found = await parse(task, title, ignored);
    const old = found.tokens.filter((t) => t.end <= start || t.start >= end);
    if (old.length > 0) {
      ignored.push(...old.map((t): Span => [t.start, t.end]));
      continue;
    }
    // Nothing but a date is still a title.
    if (found.tokens.length === 0 || !found.content) return { ...asTyped(title), untimed: found.untimed_reminders };
    return { tokens: found.tokens, change: changeOf(task, found), reminders: found.reminders, untimed: found.untimed_reminders };
  }
  return asTyped(title);
}
