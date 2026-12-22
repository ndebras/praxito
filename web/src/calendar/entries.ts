import type { Project, Task } from "../api/client";
import type { components } from "../api/schema";
import { projectColor } from "../projects/colors";
import type { ColorKey } from "../views/viewOptions";
import { plainTitle } from "../tasks/format";

export type Appointment = components["schemas"]["AppointmentOut"];
export type CalendarData = components["schemas"]["CalendarOut"];

/** How long a task without a duration shows in the hours of a day. */
export const DEFAULT_MINUTES = 30;

const NO_COLOR = "var(--mui-palette-grey-500)";

/** P1 to P3 in the colors of their checkbox; P4 is grey. */
const PRIORITY_COLORS: Record<number, string> = {
  1: "var(--mui-palette-error-main)",
  2: "var(--mui-palette-warning-main)",
  3: "var(--mui-palette-info-main)",
};

export type ColorSources = { projects: Map<string, Project>; labels: Map<string, string> };

/** The color of a task's block (VUE-06): its priority, its project or its first label. */
export function taskColor(task: Task, by: ColorKey, { projects, labels }: ColorSources): string {
  if (by === "priority") return PRIORITY_COLORS[task.priority] ?? NO_COLOR;
  const stored = by === "project" ? projects.get(task.project_id)?.color : labels.get(task.labels[0]?.toLowerCase() ?? "");
  return stored ? projectColor(stored) : NO_COLOR;
}

/** `minutes` after a local date and time, without a zone: "2027-01-05T15:30". */
export function addMinutes(local: string, minutes: number): string {
  return new Date(Date.parse(`${local}Z`) + minutes * 60_000).toISOString().slice(0, 16);
}

export type CalendarEvent = {
  id: string;
  title: string;
  start: string;
  end?: string;
  allDay: boolean;
  /** The background: a tint of the bar. */
  color: string;
  startEditable: boolean;
  durationEditable: boolean;
  extendedProps: { task: Task; projected: boolean; deadline: boolean; barColor: string };
};

/** Where a task is being added: a day, and a time unless it is for the whole day. */
export type Slot = { day: string; time: string | null };

/** The block where the title of a new task is typed. */
export function toDraftEvent({ day, time }: Slot) {
  const start = time ? `${day}T${time}` : day;
  return {
    id: `draft:${start}`,
    title: "",
    start,
    end: time ? addMinutes(start, DEFAULT_MINUTES) : undefined,
    allDay: time === null,
    color: "color-mix(in srgb, var(--mui-palette-primary-main) 16%, var(--mui-palette-background-default))",
    startEditable: false,
    durationEditable: false,
    extendedProps: { draft: true },
  };
}

/** A description in Markdown as one line of plain text, for the inside of a block. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, "")
    .replace(/[*_`#>~]+|-{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export type AppointmentEvent = Omit<CalendarEvent, "extendedProps"> & { extendedProps: { appointment: Appointment } };

/** The appointments of the external agenda (PLA-09): there to plan around, never to change. */
export function toAppointmentEvents(appointments: Appointment[]): AppointmentEvent[] {
  return appointments.map((appointment) => ({
    id: `appointment:${appointment.id}`,
    title: appointment.title,
    start: appointment.start,
    end: appointment.end,
    allDay: appointment.all_day,
    color: "var(--mui-palette-background-default)",
    startEditable: false,
    durationEditable: false,
    extendedProps: { appointment },
  }));
}

/** The blocks of a calendar; `tasks` are the ones left by the view's filters. */
export function toEvents(data: CalendarData, tasks: Task[], by: ColorKey, sources: ColorSources): CalendarEvent[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return data.entries.flatMap((entry) => {
    const task = byId.get(entry.task_id);
    if (!task) return [];
    const start = entry.time ? `${entry.day}T${entry.time.slice(0, 5)}` : entry.day;
    const barColor = taskColor(task, by, sources);
    return [
      {
        id: `${task.id}:${entry.deadline ? "deadline" : entry.projected ? entry.day : "due"}`,
        title: plainTitle(task.content),
        start,
        end: entry.time ? addMinutes(start, task.duration_minutes ?? DEFAULT_MINUTES) : undefined,
        allDay: !entry.time,
        color: entry.deadline ? "var(--mui-palette-background-default)" : `color-mix(in srgb, ${barColor} 16%, var(--mui-palette-background-default))`,
        // A deadline is changed in the task. A later date is not the task's own yet; a completed task is in the past.
        startEditable: !entry.deadline && !entry.projected && !task.is_completed,
        durationEditable: !entry.projected && !task.is_completed && entry.time !== null,
        extendedProps: { task, projected: entry.projected, deadline: entry.deadline, barColor },
      },
    ];
  });
}
