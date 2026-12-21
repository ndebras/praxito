import { Alert, Box, Button, Chip, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap, type Task } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { localMoment } from "../activity/ActivityPage";
import { dayLabel, isoToday } from "../tasks/format";

type Reminder = components["schemas"]["ReminderOut"];

const BEFORE = [
  { label: "At the task's time", minutes: 0 },
  { label: "10 min before", minutes: 10 },
  { label: "30 min before", minutes: 30 },
  { label: "1 hour before", minutes: 60 },
  { label: "1 day before", minutes: 1440 },
];

/** "30 min before", "2 h before", "1 day before"… */
export function beforeLabel(minutes: number): string {
  if (minutes === 0) return "At the task's time";
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes > 1440 ? "s" : ""} before`;
  if (minutes % 60 === 0) return `${minutes / 60} h before`;
  return `${minutes} min before`;
}

export function reminderLabel(reminder: Reminder, timezone: string, today: string): string {
  if (reminder.remind_at) {
    const { day, time } = localMoment(reminder.remind_at, timezone);
    return `${dayLabel(day, today)} ${time}`;
  }
  return beforeLabel(reminder.minutes_before ?? 0);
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

/**
 * Reminders of a task (PLA-06): before its time, or at a moment; and the automatic one of
 * the settings, which a task with a time can turn off.
 */
export function Reminders({ task }: { task: Task }) {
  const client = useQueryClient();
  const me = useMe();
  const timezone = me.data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone);
  const key = ["tasks", "reminders", task.id];
  const list = useQuery({
    queryKey: key,
    queryFn: () => unwrap(api.GET("/api/v1/tasks/{task_id}/reminders", { params: { path: { task_id: task.id } } })),
  });
  const [choice, setChoice] = useState("");
  const [moment, setMoment] = useState("");
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: (body: { minutes_before?: number; remind_at?: string }) =>
      unwrap(api.POST("/api/v1/tasks/{task_id}/reminders", { params: { path: { task_id: task.id } }, body })),
    onSuccess: () => {
      setChoice("");
      setMoment("");
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/api/v1/reminders/{reminder_id}", { params: { path: { reminder_id: id } } })),
    onSuccess: () => void refresh(),
  });
  const automatic = task.due_time ? (me.data?.auto_reminder_minutes ?? null) : null;
  const setAutomatic = useMutation({
    mutationFn: (on: boolean) => unwrap(api.PATCH("/api/v1/tasks/{task_id}", { params: { path: { task_id: task.id } }, body: { auto_reminder: on } })),
    onSuccess: () => {
      setChoice("");
      return client.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const pick = (value: string) => {
    setChoice(value);
    if (value === "auto") return setAutomatic.mutate(true);
    if (value !== "" && value !== "at") add.mutate({ minutes_before: Number(value) });
  };
  return (
    <Box component="section" aria-label="Reminders">
      <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
        Reminders
      </Typography>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 1 }}>
        {automatic !== null && task.auto_reminder && <Chip variant="outlined" label={`${beforeLabel(automatic)} (automatic)`} onDelete={() => setAutomatic.mutate(false)} />}
        {(list.data ?? []).map((r) => (
          <Chip key={r.id} label={reminderLabel(r, timezone, today)} onDelete={() => remove.mutate(r.id)} />
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <TextField select size="small" label="Add a reminder" value={choice} onChange={(e) => pick(e.target.value)} sx={{ minWidth: 200 }}>
          {task.due_time ? BEFORE.map((b) => <MenuItem key={b.minutes} value={String(b.minutes)}>{b.label}</MenuItem>) : null}
          {automatic !== null && !task.auto_reminder && <MenuItem value="auto">{beforeLabel(automatic)} (automatic)</MenuItem>}
          <MenuItem value="at">At a moment…</MenuItem>
        </TextField>
        {choice === "at" && (
          <>
            <TextField size="small" type="datetime-local" label="Moment" value={moment} onChange={(e) => setMoment(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Button disabled={!moment || add.isPending} onClick={() => add.mutate({ remind_at: zonedInstant(moment, timezone) })}>
              Add
            </Button>
          </>
        )}
      </Stack>
      {setAutomatic.isError && <Alert severity="error" sx={{ mt: 1 }}>Not changed: {setAutomatic.error.message}</Alert>}
      {add.isError && <Alert severity="error" sx={{ mt: 1 }}>Not added: {add.error.message}</Alert>}
    </Box>
  );
}
