import { Alert, MenuItem, Stack, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { beforeLabel } from "../reminders/Reminders";

type Choice = components["schemas"]["ReminderSettings"];

const DELAYS = [0, 5, 10, 15, 30, 60, 120, 1440];
const EMAILS = [
  { value: "never", label: "Never" },
  { value: "fallback", label: "Only when no notification could be sent" },
  { value: "always", label: "Always, with the notification" },
];

/** What reminders do for every task: the automatic one, and emails. */
export function ReminderSettings({ emailReady }: { emailReady: boolean }) {
  const client = useQueryClient();
  const me = useMe();
  const save = useMutation({
    mutationFn: (body: Partial<Choice>) => unwrap(api.PATCH("/api/v1/settings/reminders", { body: body as Choice })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["me"] }),
  });
  if (!me.data) return null;
  const minutes = me.data.auto_reminder_minutes;
  const delays = minutes === null || DELAYS.includes(minutes) ? DELAYS : [...DELAYS, minutes].sort((a, b) => a - b);
  return (
    <Stack spacing={2.5} sx={{ mt: 3, maxWidth: 420 }}>
      <TextField
        select
        size="small"
        label="Automatic reminder"
        value={minutes === null ? "off" : String(minutes)}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ auto_reminder_minutes: e.target.value === "off" ? null : Number(e.target.value) })}
        helperText="For every task with a time; it can be turned off in a task."
      >
        <MenuItem value="off">None</MenuItem>
        {delays.map((m) => (
          <MenuItem key={m} value={String(m)}>
            {beforeLabel(m)}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        size="small"
        label="Reminders by email"
        value={me.data.reminder_email}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ reminder_email: e.target.value as Choice["reminder_email"] })}
        helperText={emailReady ? undefined : "Emails are not set up on this server yet."}
      >
        {EMAILS.map((o) => (
          <MenuItem key={o.value} value={o.value}>
            {o.label}
          </MenuItem>
        ))}
      </TextField>
      {save.isError && <Alert severity="error">Not saved: {save.error.message}</Alert>}
    </Stack>
  );
}
