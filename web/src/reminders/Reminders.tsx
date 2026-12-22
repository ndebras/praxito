import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import SnoozeIcon from "@mui/icons-material/Snooze";
import { Alert, Box, Button, Chip, IconButton, List, ListItem, ListItemText, Menu, MenuItem, Stack, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, unwrap, type Task } from "../api/client";
import { useMe } from "../app/session";
import { isoToday } from "../tasks/format";
import { ReminderForm } from "./ReminderForm";
import { beforeLabel, firesAt, instantLabel, laterChoices, momentChoices, type Reminder, type ReminderBody } from "./moments";

const BEFORE = [0, 10, 30, 60, 1440];

/** What the form does: add a reminder, change one, or put one off (null: the automatic one). */
type FormState = { mode: "add" } | { mode: "change"; reminder: Reminder } | { mode: "postpone"; id: string | null; from: number };

/** The current time, in milliseconds, kept up to date. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Reminders of a task (PLA-06): before its time, or at a moment; and the automatic one of
 * the settings, which a task with a time can turn off. Each can be put off.
 */
export function Reminders({ task }: { task: Task }) {
  const client = useQueryClient();
  const me = useMe();
  const now = useNow();
  const timezone = me.data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone, new Date(now));
  const path = { task_id: task.id };
  const list = useQuery({
    queryKey: ["tasks", "reminders", task.id],
    queryFn: () => unwrap(api.GET("/api/v1/tasks/{task_id}/reminders", { params: { path } })),
  });
  const [form, setForm] = useState<FormState | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; id: string | null; from: number } | null>(null);
  // Every change goes through here: one error shown, one refresh.
  const change = useMutation({
    mutationFn: (send: () => Promise<unknown>) => send(),
    onSuccess: () => setForm(null),
    onSettled: () => client.invalidateQueries({ queryKey: ["tasks"] }),
  });
  const add = (body: ReminderBody) => change.mutate(() => unwrap(api.POST("/api/v1/tasks/{task_id}/reminders", { params: { path }, body })));
  const remove = (id: string) => change.mutate(() => unwrap(api.DELETE("/api/v1/reminders/{reminder_id}", { params: { path: { reminder_id: id } } })));
  const setAutomatic = (on: boolean) => change.mutate(() => unwrap(api.PATCH("/api/v1/tasks/{task_id}", { params: { path }, body: { auto_reminder: on } })));
  const postpone = (id: string | null, until: string) =>
    change.mutate(() => unwrap(api.POST("/api/v1/tasks/{task_id}/reminders/postpone", { params: { path }, body: { reminder_id: id, until } })));
  const save = (body: ReminderBody) => {
    if (form?.mode === "change") {
      const { id } = form.reminder;
      return change.mutate(() => unwrap(api.PATCH("/api/v1/reminders/{reminder_id}", { params: { path: { reminder_id: id } }, body })));
    }
    if (form?.mode === "postpone" && body.remind_at) return postpone(form.id, body.remind_at);
    add(body);
  };

  const automatic = task.due_time ? (me.data?.auto_reminder_minutes ?? null) : null;
  const reminders = list.data ?? [];
  const rows = reminders.map((r) => ({
    id: r.id as string | null,
    label: r.remind_at ? instantLabel(Date.parse(r.remind_at), timezone, today) : beforeLabel(r.minutes_before ?? 0),
    before: !r.remind_at,
    at: firesAt(r, task, timezone),
    sentFor: r.sent_for,
    reminder: r as Reminder | null,
  }));
  if (automatic !== null && task.auto_reminder) {
    const at = firesAt({ remind_at: null, minutes_before: automatic }, task, timezone);
    rows.unshift({ id: null, label: `${beforeLabel(automatic)} (automatic)`, before: true, at, sentFor: task.auto_sent_for, reminder: null });
  }
  const detail = ({ at, before, sentFor }: (typeof rows)[number]) => {
    if (at === null) return "Goes off once the task has a time";
    const when = before ? instantLabel(at, timezone, today) : "";
    const state = at <= now ? "Past" : sentFor && Date.parse(sentFor) === at ? "Skipped this time" : "";
    return [when, state].filter(Boolean).join(" · ");
  };

  const choices: { label: string; add: () => void }[] = task.due_time
    ? BEFORE.filter((minutes) => {
        const at = firesAt({ remind_at: null, minutes_before: minutes }, task, timezone);
        const known = reminders.some((r) => r.minutes_before === minutes) || (task.auto_reminder && automatic === minutes);
        return !known && at !== null && (at > now || task.recurrence_rule !== null);
      }).map((minutes) => ({ label: beforeLabel(minutes), add: () => add({ minutes_before: minutes }) }))
    : momentChoices(now, timezone).map(({ label, at }) => ({ label, add: () => add({ remind_at: new Date(at).toISOString() }) }));

  return (
    <Box component="section" aria-label="Reminders">
      <Typography variant="subtitle2" component="h3">
        Reminders
      </Typography>
      <List dense disablePadding>
        {rows.map((row) => (
          <ListItem key={row.id ?? "automatic"} disableGutters>
            <ListItemText primary={row.label} secondary={detail(row)} />
            {!task.is_completed && row.at !== null && (
              <IconButton
                size="small"
                aria-label={`Postpone: ${row.label}`}
                title="Postpone"
                onClick={(e) => setMenu({ anchor: e.currentTarget, id: row.id, from: Math.max(row.at ?? now, now) })}
              >
                <SnoozeIcon fontSize="small" />
              </IconButton>
            )}
            {row.reminder && (
              <IconButton size="small" aria-label={`Change: ${row.label}`} title="Change" onClick={() => row.reminder && setForm({ mode: "change", reminder: row.reminder })}>
                <EditOutlinedIcon fontSize="small" />
              </IconButton>
            )}
            <IconButton size="small" aria-label={`Remove: ${row.label}`} title="Remove" onClick={() => (row.id === null ? setAutomatic(false) : remove(row.id))}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </ListItem>
        ))}
      </List>
      <Menu anchorEl={menu?.anchor} open={menu !== null} onClose={() => setMenu(null)}>
        {menu &&
          laterChoices(menu.from, timezone).map(({ label, at }) => (
            <MenuItem
              key={label}
              onClick={() => {
                postpone(menu.id, new Date(at).toISOString());
                setMenu(null);
              }}
            >
              <ListItemText primary={label} secondary={instantLabel(at, timezone, today)} />
            </MenuItem>
          ))}
        {menu && (
          <MenuItem
            onClick={() => {
              setForm({ mode: "postpone", id: menu.id, from: menu.from });
              setMenu(null);
            }}
          >
            Choose a date and time…
          </MenuItem>
        )}
      </Menu>
      {form ? (
        <ReminderForm
          key={form.mode === "change" ? form.reminder.id : form.mode}
          title={{ add: "New reminder", change: "Change the reminder", postpone: "Postpone the reminder" }[form.mode]}
          action={{ add: "Add", change: "Save", postpone: "Postpone" }[form.mode]}
          task={task}
          timezone={timezone}
          now={now}
          initial={form.mode === "change" ? form.reminder : form.mode === "postpone" ? { remind_at: new Date(form.from).toISOString(), minutes_before: null } : null}
          momentOnly={form.mode === "postpone"}
          busy={change.isPending}
          onSave={save}
          onCancel={() => setForm(null)}
        />
      ) : (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mt: 0.5 }}>
          {automatic !== null && !task.auto_reminder && (
            <Chip icon={<AddIcon />} variant="outlined" label={`${beforeLabel(automatic)} (automatic)`} onClick={() => setAutomatic(true)} />
          )}
          {choices.map((choice) => (
            <Chip key={choice.label} icon={<AddIcon />} variant="outlined" label={choice.label} disabled={change.isPending} onClick={choice.add} />
          ))}
          <Button size="small" onClick={() => setForm({ mode: "add" })}>
            Other…
          </Button>
        </Stack>
      )}
      {change.isError && <Alert severity="error" sx={{ mt: 1 }}>Not saved: {change.error.message}</Alert>}
    </Box>
  );
}
