import { Alert, Button } from "@mui/material";
import { useState } from "react";
import { ReturnDialog } from "./ReturnDialog";
import { useStopVacation, useVacation, vacationLabel } from "./vacation";

/** On Today: the vacation in progress, or the tasks to reschedule after one (PLA-10). */
export function VacationBanner({ today }: { today: string }) {
  const vacation = useVacation().data;
  const stop = useStopVacation();
  const [open, setOpen] = useState(false);
  if (vacation?.current?.active) {
    return (
      <Alert
        severity="info"
        sx={{ mb: 1 }}
        action={
          <Button color="inherit" size="small" disabled={stop.isPending} onClick={() => stop.mutate()}>
            I am back
          </Button>
        }
      >
        {vacationLabel(vacation.current)}: reminders and streaks are paused.
        {stop.isError && ` Not ended: ${stop.error.message}`}
      </Alert>
    );
  }
  const back = vacation?.back;
  if (!back) return null;
  const n = back.tasks.length;
  return (
    <>
      <Alert
        severity="info"
        sx={{ mb: 1 }}
        action={
          <Button color="inherit" size="small" onClick={() => setOpen(true)}>
            Reschedule
          </Button>
        }
      >
        Welcome back! {n === 1 ? "1 task was" : `${n} tasks were`} due during your vacation.
      </Alert>
      {open && <ReturnDialog back={back} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}
