import { ApiError, server, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { isoToday, plainTitle, shortDay } from "../tasks/format";
import { addReminders, readRepeat, readTitle } from "../tasks/titleWords";
import type { Change } from "./changes";
import { copy } from "./copy";
import { deviceId } from "./db";
import { alone, queue, type News, type Queued } from "./queue";

type Outcome = components["schemas"]["OfflineOutcome"];

/** How many changes go at once: the server takes 200. */
const AT_ONCE = 50;

const NAMES: Record<string, string> = {
  content: "Title",
  description: "Description",
  comment: "Comment",
  priority: "Priority",
  due_date: "Date",
  due_time: "Time",
  recurrence_text: "Repeat",
  deadline_date: "Deadline",
  duration_minutes: "Duration (min)",
  project_id: "Project",
  section_id: "Section",
  parent_id: "Parent task",
};

/** A value that was not kept, as the user gave it. */
function shown(key: string, value: unknown): string {
  if (value === null || value === "") return "none";
  const text = String(value);
  if (key === "due_date" || key === "deadline_date") return shortDay(text, true);
  if (key === "due_time") return text.slice(0, 5);
  if (key === "priority") return `P${text}`;
  if (key === "project_id") return copy.data.project.get(text)?.name ?? text;
  if (key === "section_id") return copy.data.section.get(text)?.name ?? text;
  if (key === "parent_id") return plainTitle(copy.data.task.get(text)?.content ?? text);
  return text;
}

/** What to tell of a change, or null when it did what one expects. */
export function newsOf({ id, title, task_id, notes, discarded, status, message }: Outcome, kind?: Change["kind"]): News | null {
  const task = title ? `“${plainTitle(title)}”` : "A task";
  const has = (note: Outcome["notes"][number]) => notes.includes(note);
  const said: string[] = [];
  if (status === "refused" && kind === "quick_add") said.push(`${task} could not be added (${message ?? "refused"}). It is in Waiting, to be corrected.`);
  else if (status === "refused") said.push(`${task}: a change made offline could not be saved (${message ?? "refused"}).`);
  if (has("recreated")) said.push(`${task} was deleted elsewhere. As you changed it offline, it was created again${has("inbox") ? ", in the Inbox as its project is gone" : ""}.`);
  else if (has("restored")) said.push(`${task} was deleted elsewhere. As you changed it offline, it is back.`);
  else if (has("inbox")) said.push(`The project of ${task} is gone: the task is in the Inbox.`);
  if (has("no_section")) said.push(`The section of ${task} is gone: the task is in its project, without section.`);
  if (has("kept")) said.push(`${task} was changed elsewhere after you deleted it offline: it was kept.`);
  const lost = Object.entries(discarded).flatMap(([key, value]) => (NAMES[key] ? [{ name: NAMES[key], value: shown(key, value) }] : []));
  if (lost.length > 0) said.push(`${task} was changed elsewhere after your change made offline. Yours was not kept:`);
  return said.length > 0 ? { id, text: said.join(" "), lost, task_id: status === "refused" && !task_id ? null : task_id } : null;
}

/** A change whose typed words were read, with the day they were written as "today". */
async function read(item: Queued): Promise<{ change: Change; reminders: number[]; news?: News }> {
  const { change, typed, before } = item;
  if (!typed || !before) return { change, reminders: [] };
  const reader = { client: server, today: isoToday(copy.me?.timezone ?? "Europe/Brussels", new Date(change.at)) };
  const filled = ({ labels, ...found }: Partial<Omit<typeof before, "labels">> & { labels?: string[] }): Change => ({
    ...change,
    changes: found,
    task: { ...change.task, ...found },
    add_labels: labels?.filter((name) => !before.labels.includes(name)) ?? [],
  });
  try {
    if ("title" in typed) {
      const { change: found, reminders } = await readTitle({ ...before, content: typed.title }, change.changes?.content ?? "", [], reader);
      return { change: filled(found), reminders };
    }
    const found = await readRepeat(before, typed.repeat, reader);
    if (found) return { change: filled(found), reminders: [] };
  } catch (error) {
    // Nobody answered, or the session ended: later. Refused: it stays as it was typed.
    if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500 || error.status === 401 || error.status === 403) throw error;
    if ("title" in typed) return { change, reminders: [] };
  }
  const text = `“${plainTitle(before.content)}”: “${typed.repeat}”, typed offline, was not understood. The task does not repeat that way.`;
  return { change, reminders: [], news: { id: change.id, text, task_id: change.task_id } };
}

/**
 * Sends the changes made offline, oldest first, and keeps what the user has to know. Answers
 * whether there were some. Throws when the server cannot take them: they stay for the next time,
 * and a change that was received already is not done twice.
 */
export async function sendChanges(): Promise<boolean> {
  if (queue.items.length === 0) return false;
  await alone(async () => {
    await queue.read();
    const { erased } = copy;
    while (queue.items.length > 0) {
      const items = queue.items.slice(0, AT_ONCE);
      const ready = [];
      for (const item of items) ready.push(await read(item));
      const changes = ready.filter((r) => !r.news).map((r) => r.change);
      const outcomes =
        changes.length > 0 ? await unwrap(server.POST("/api/v1/offline/changes", { body: { device: await deviceId(), sent_at: new Date().toISOString(), changes } })) : [];
      if (erased !== copy.erased) return;
      const news = [...ready.flatMap((r) => r.news ?? []), ...outcomes.flatMap((o) => newsOf(o, items.find((i) => i.change.id === o.id)?.change.kind) ?? [])];
      const refused = items.flatMap((item) => {
        const no = item.change.kind === "quick_add" && outcomes.find((o) => o.id === item.change.id && o.status === "refused");
        return no ? [{ ...item, reason: no.message ?? "refused" }] : [];
      });
      for (const { change, reminders } of ready) {
        await addReminders(change.task_id ?? "", reminders, server).catch(() => {
          news.push({ id: `${change.id}-reminders`, text: `“${plainTitle(change.changes?.content ?? "")}”: its reminder could not be added.`, task_id: change.task_id });
        });
      }
      await queue.sent(items, news, refused);
    }
  }, true);
  return true;
}
