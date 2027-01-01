import { api, unwrap, type QuickAddPreview, type Task } from "../api/client";
import type { Span } from "./Highlighted";
import { repeatPhrases } from "./repeat";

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

/** Who reads the words, and the day they were written: now, unless they waited for the network. */
export type Reader = { client?: typeof api; today?: string };

const parse = (task: Task, text: string, ignored: Span[], { client = api, today }: Reader) =>
  unwrap(client.POST("/api/v1/quick-add/parse", { body: { text, parse_dates: true, ignored, today, project_id: task.project_id, due_time: task.due_time } }));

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
export async function readTitle(task: Task, title: string, kept: Span[] = [], reader: Reader = {}): Promise<TitleReading> {
  const [start, end] = typedPart(task.content, title);
  const ignored = [...kept];
  // An element left in the title can uncover another one: a few rounds are enough.
  for (let round = 0; round < 5; round++) {
    const found = await parse(task, title, ignored, reader);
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

/** Reads how often a task repeats, as typed in its Repeat field; null when it is not understood. */
export async function readRepeat(task: Pick<Task, "due_date">, text: string, { client = api, today }: Reader = {}): Promise<TitleChange | null> {
  for (const phrase of repeatPhrases(text)) {
    const parsed = await unwrap(client.POST("/api/v1/quick-add/parse", { body: { text: phrase, parse_dates: true, today } }));
    // Words left over mean that it was read as something else.
    if (!parsed.recurrence_rule || parsed.content.trim() || parsed.reminders.length > 0) continue;
    return {
      recurrence_text: parsed.recurrence_text,
      recurrence_rule: parsed.recurrence_rule,
      recurrence_from_completion: parsed.recurrence_from_completion,
      recurrence_until: parsed.recurrence_until,
      due_date: task.due_date ?? parsed.due_date,
    };
  }
  return null;
}

/** Adds reminders, in minutes before the task's time, that it does not have yet; returns their ids. */
export async function addReminders(taskId: string, minutes: number[], client = api): Promise<string[]> {
  if (minutes.length === 0) return [];
  const path = { task_id: taskId };
  const existing = await unwrap(client.GET("/api/v1/tasks/{task_id}/reminders", { params: { path } }));
  const added = [];
  for (const minutes_before of minutes) {
    if (existing.some((r) => r.minutes_before === minutes_before)) continue;
    added.push((await unwrap(client.POST("/api/v1/tasks/{task_id}/reminders", { params: { path }, body: { minutes_before } }))).id);
  }
  return added;
}
