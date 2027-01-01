import type { Task } from "../api/client";

/** Today's date (YYYY-MM-DD) in a time zone. */
export function isoToday(timeZone: string, now = new Date()): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

/** Day (YYYY-MM-DD) and time (HH:MM) of an instant in a time zone. */
export function localMoment(iso: string, timeZone: string): { day: string; time: string } {
  const date = new Date(iso);
  // A year under 1000 comes without its zeros ("202-12-24"), which no date function reads.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(date).padStart(10, "0");
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  return { day, time };
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** "Mon 4 Jan", with the year when asked: "Mon 4 Jan 2027". */
export function shortDay(iso: string, withYear = false): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(new Date(`${iso}T00:00:00Z`));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const label = `${part("weekday")} ${part("day")} ${part("month")}`;
  return withYear ? `${label} ${part("year")}` : label;
}

/** "Today", "Tomorrow", "Yesterday", "Mon 4 Jan", or "Mon 4 Jan 2027" outside the current year. */
export function dayLabel(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  if (iso === addDays(today, -1)) return "Yesterday";
  return shortDay(iso, iso.slice(0, 4) !== today.slice(0, 4));
}

/** Due date and time as shown under a task, e.g. "Tomorrow 15:00". */
export function dueLabel(task: Task, today: string): string | null {
  if (!task.due_date) return null;
  const time = task.due_time ? ` ${task.due_time.slice(0, 5)}` : "";
  return `${dayLabel(task.due_date, today)}${time}`;
}

export function isOverdue(task: Task, today: string): boolean {
  return task.due_date !== null && task.due_date < today;
}

/** Colors of P1 (most urgent) to P4 (default), as MUI palette keys. */
export const PRIORITY_COLORS = {
  1: "error.main",
  2: "warning.main",
  3: "info.main",
  4: "text.secondary",
} as const;

export function priorityColor(priority: number): string {
  return PRIORITY_COLORS[priority as keyof typeof PRIORITY_COLORS] ?? PRIORITY_COLORS[4];
}

/** "past" once the deadline is over, "soon" within two days (PLA-03), else null. */
export function deadlineState(task: Task, today: string): "past" | "soon" | null {
  if (!task.deadline_date) return null;
  if (task.deadline_date < today) return "past";
  if (task.deadline_date <= addDays(today, 2)) return "soon";
  return null;
}

/** "45 min", "1 h", "1 h 30". */
export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, "0")}` : `${hours} h`;
}

/** Day of the week of an ISO date, 1 = Monday … 7 = Sunday. */
function isoWeekday(iso: string): number {
  return ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

/** Quick reschedule targets (PLA-05): today, tomorrow, this weekend, next week. */
export function quickDates(today: string): { label: string; date: string }[] {
  const weekday = isoWeekday(today);
  const weekend = weekday >= 6 ? today : addDays(today, 6 - weekday);
  return [
    { label: "Today", date: today },
    { label: "Tomorrow", date: addDays(today, 1) },
    { label: "This weekend", date: weekend },
    { label: "Next week", date: addDays(today, 8 - weekday) },
  ];
}

/** A title with the text of its links in place of their Markdown, where it cannot show them. */
export function plainTitle(title: string): string {
  return title.replace(/\[([^\]\n]+)\]\((?:https?:\/\/|mailto:)[^)\s]+\)/g, "$1");
}
