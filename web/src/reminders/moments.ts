import { localMoment } from "../activity/ActivityPage";
import type { Task } from "../api/client";
import type { components } from "../api/schema";
import { addDays, dayLabel, durationLabel } from "../tasks/format";

export type Reminder = components["schemas"]["ReminderOut"];
export type ReminderBody = { minutes_before?: number; remind_at?: string };

/** "30 min before", "2 h before", "1 day before"… */
export function beforeLabel(minutes: number): string {
  if (minutes === 0) return "At the task's time";
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes > 1440 ? "s" : ""} before`;
  return `${durationLabel(minutes)} before`;
}

/** "Today 14:30": an instant, in milliseconds, in a zone. */
export function instantLabel(at: number, timezone: string, today: string): string {
  const { day, time } = localMoment(new Date(at).toISOString(), timezone);
  return `${dayLabel(day, today)} ${time}`;
}

/** A local "YYYY-MM-DDTHH:MM" in a zone, as an ISO instant with its offset. */
export function zonedInstant(local: string, timezone: string): string {
  const asUtc = new Date(`${local}:00Z`);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(asUtc);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  const offset = shown - asUtc.getTime(); // the zone's offset at that moment
  return new Date(asUtc.getTime() - offset).toISOString();
}

/** When a reminder goes off, in milliseconds; null before a task without a time. Minutes are
 * counted on the clock of the task's zone, as the server does. */
export function firesAt(reminder: Pick<Reminder, "remind_at" | "minutes_before">, task: Task, timezone: string): number | null {
  if (reminder.remind_at) return Date.parse(reminder.remind_at);
  if (!task.due_date || !task.due_time) return null;
  const local = Date.parse(`${task.due_date}T${task.due_time.slice(0, 5)}:00Z`) - (reminder.minutes_before ?? 0) * 60_000;
  return Date.parse(zonedInstant(new Date(local).toISOString().slice(0, 16), task.due_timezone ?? timezone));
}

type Choice = { label: string; at: number };

/** Moments offered for a task without a time. */
export function momentChoices(now: number, timezone: string): Choice[] {
  const { day } = localMoment(new Date(now).toISOString(), timezone);
  const at = (date: string, time: string) => Date.parse(zonedInstant(`${date}T${time}`, timezone));
  return [
    { label: "This evening 18:00", at: at(day, "18:00") },
    { label: "Tomorrow 09:00", at: at(addDays(day, 1), "09:00") },
  ].filter((choice) => choice.at > now);
}

/** Where a reminder can be put off to, from its moment or from now once it is past. */
export function laterChoices(from: number, timezone: string): Choice[] {
  const minute = 60_000;
  const start = Math.ceil(from / minute) * minute;
  const { day } = localMoment(new Date(from).toISOString(), timezone);
  const evening = Date.parse(zonedInstant(`${day}T18:00`, timezone));
  return [
    { label: "10 min later", at: start + 10 * minute },
    { label: "1 hour later", at: start + 60 * minute },
    ...(evening > start + 60 * minute ? [{ label: "That evening", at: evening }] : []),
    { label: "The next morning", at: Date.parse(zonedInstant(`${addDays(day, 1)}T09:00`, timezone)) },
  ];
}
