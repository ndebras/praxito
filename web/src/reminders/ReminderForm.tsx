import { Box, Button, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useState } from "react";
import { localMoment } from "../activity/ActivityPage";
import type { Task } from "../api/client";
import { addDays, isoToday } from "../tasks/format";
import { firesAt, instantLabel, zonedInstant, type Reminder, type ReminderBody } from "./moments";

const UNITS = { minutes: 1, hours: 60, days: 1440 };
type Unit = keyof typeof UNITS;
const MAX = 7 * 1440;

function inUnit(minutes: number): { amount: string; unit: Unit } {
  const unit = minutes > 0 && minutes % 1440 === 0 ? "days" : minutes > 0 && minutes % 60 === 0 ? "hours" : "minutes";
  return { amount: String(minutes / UNITS[unit]), unit };
}

/** The exact moment of a reminder: a duration before the task's time, or a date and a time.
 * Says when it will go off before it is saved. */
export function ReminderForm(props: {
  title: string;
  action: string;
  task: Task;
  timezone: string;
  now: number;
  initial: Pick<Reminder, "remind_at" | "minutes_before"> | null;
  momentOnly: boolean;
  busy: boolean;
  onSave: (body: ReminderBody) => void;
  onCancel: () => void;
}) {
  const { task, timezone, now, initial } = props;
  const today = isoToday(timezone, new Date(now));
  const canBefore = !props.momentOnly && task.due_time !== null;
  const [before, setBefore] = useState(canBefore && !initial?.remind_at);
  const [duration, setDuration] = useState(() => inUnit(initial?.minutes_before ?? 15));
  const [moment, setMoment] = useState(() => {
    if (initial?.remind_at) return localMoment(initial.remind_at, timezone);
    return { day: task.due_date && task.due_date > today ? task.due_date : addDays(today, 1), time: "09:00" };
  });

  const minutes = Math.round(Number(duration.amount) * UNITS[duration.unit]);
  const validMinutes = duration.amount.trim() !== "" && minutes >= 0 && minutes <= MAX;
  const isBefore = before && canBefore;
  let at: number | null = null;
  if (isBefore) at = validMinutes ? firesAt({ remind_at: null, minutes_before: minutes }, task, timezone) : null;
  else if (moment.day && moment.time) at = Date.parse(zonedInstant(`${moment.day}T${moment.time}`, timezone));
  const past = at !== null && at <= now;
  // A reminder before a recurring task serves for the next dates.
  const allowed = at !== null && (!past || (isBefore && task.recurrence_rule !== null));
  let preview = "Choose a date and a time";
  if (isBefore && !validMinutes) preview = "From 0 minutes to 7 days before";
  if (at !== null) preview = past ? `${instantLabel(at, timezone, today)} is already past` : `Goes off ${instantLabel(at, timezone, today)}`;

  return (
    <Box
      component="form"
      aria-label={props.title}
      sx={{ mt: 1, p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (at === null || !allowed) return;
        props.onSave(isBefore ? { minutes_before: minutes } : { remind_at: new Date(at).toISOString() });
      }}
    >
      <Stack spacing={1.5}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {props.title}
        </Typography>
        {canBefore && (
          <ToggleButtonGroup exclusive fullWidth size="small" value={before} aria-label="Kind of reminder" onChange={(_, value: boolean | null) => value !== null && setBefore(value)}>
            <ToggleButton value={true}>Before the task</ToggleButton>
            <ToggleButton value={false}>Date and time</ToggleButton>
          </ToggleButtonGroup>
        )}
        {isBefore ? (
          <Stack direction="row" spacing={1}>
            <TextField
              autoFocus
              size="small"
              type="number"
              label="How long"
              value={duration.amount}
              onChange={(e) => setDuration({ ...duration, amount: e.target.value })}
              slotProps={{ htmlInput: { min: 0, step: "any" } }}
              sx={{ flex: 1 }}
            />
            <TextField select size="small" label="Unit" value={duration.unit} onChange={(e) => setDuration({ ...duration, unit: e.target.value as Unit })} sx={{ flex: 1 }}>
              {Object.keys(UNITS).map((unit) => (
                <MenuItem key={unit} value={unit}>
                  {unit} before
                </MenuItem>
              ))}
            </TextField>
          </Stack>
        ) : (
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="date" label="Day" value={moment.day} onChange={(e) => setMoment({ ...moment, day: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1 }} />
            <TextField size="small" type="time" label="At" value={moment.time} onChange={(e) => setMoment({ ...moment, time: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1 }} />
          </Stack>
        )}
        <Typography variant="body2" role="status" color={allowed ? "text.secondary" : "error"}>
          {preview}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
          <Button size="small" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button size="small" type="submit" variant="contained" disabled={!allowed || props.busy}>
            {props.action}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
