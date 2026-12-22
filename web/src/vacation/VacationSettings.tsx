import VacationIcon from "@mui/icons-material/BeachAccessOutlined";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import { useMe } from "../app/session";
import { isoToday } from "../tasks/format";
import { taskKeys } from "../tasks/useTasks";
import { useStopVacation, useVacation, vacationLabel } from "./vacation";
import { SettingsSection } from "../settings/SettingsSection";

function Days({ start, end, planned, today }: { start: string; end: string; planned: boolean; today: string }) {
  const client = useQueryClient();
  const [first, setFirst] = useState(start);
  const [last, setLast] = useState(end);
  const save = useMutation({
    mutationFn: () => unwrap(api.PUT("/api/v1/vacation", { body: { start: first, end: last || null } })),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
  const wrong = last !== "" && last < (first > today ? first : today);
  const changed = !planned || first !== start || last !== end;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (first && !wrong && changed) save.mutate();
  };
  return (
    <form onSubmit={submit} aria-label="Vacation">
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "flex-start" } }}>
        <TextField type="date" size="small" label="First day" value={first} onChange={(e) => setFirst(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField
          type="date"
          size="small"
          label="Last day"
          value={last}
          onChange={(e) => setLast(e.target.value)}
          error={wrong}
          helperText={wrong ? "Today or later, after the first day" : "Empty: until you say you are back"}
          slotProps={{ inputLabel: { shrink: true } }}
        />
        <Button type="submit" variant={planned ? "outlined" : "contained"} disabled={!first || wrong || !changed || save.isPending}>
          {planned ? "Change the days" : "Turn on"}
        </Button>
      </Stack>
      {save.isError && <Alert severity="error" sx={{ mt: 1 }}>Not saved: {save.error.message}</Alert>}
    </form>
  );
}

/** Vacation mode (PLA-10): plan it, change its days, end it. */
export function VacationSettings() {
  const query = useVacation();
  const stop = useStopVacation();
  const me = useMe();
  const today = isoToday(me.data?.timezone ?? "Europe/Brussels");
  const current = query.data?.current;
  return (
    <SettingsSection
      id="vacation"
      title="Vacation"
      icon={<VacationIcon />}
      description={
        <>
          No reminder is sent and no streak is broken meanwhile. On return, Today offers to reschedule the tasks that were due.
        </>
      }
    >
      {query.isError && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => query.refetch()}>Retry</Button>}>
          Could not load the vacation: {query.error.message}
        </Alert>
      )}
      {query.isSuccess && (
        <>
          {current && (
            <Stack direction="row" spacing={2} sx={{ alignItems: "center", mb: 2 }}>
              <Typography variant="body2">{vacationLabel(current)}.</Typography>
              <Button onClick={() => stop.mutate()} disabled={stop.isPending}>
                {current.active ? "I am back" : "Cancel it"}
              </Button>
            </Stack>
          )}
          {stop.isError && <Alert severity="error" sx={{ mb: 2 }}>Not saved: {stop.error.message}</Alert>}
          {/* The fields start again from the days saved. */}
          <Days key={`${current?.start} ${current?.end}`} start={current?.start ?? today} end={current?.end ?? ""} planned={Boolean(current)} today={today} />
        </>
      )}
    </SettingsSection>
  );
}
