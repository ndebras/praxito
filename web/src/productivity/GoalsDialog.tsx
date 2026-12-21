import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";

type Goals = components["schemas"]["GoalsBody"];

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MAX = 1000;
const valid = (text: string) => /^\d+$/.test(text) && Number(text) <= MAX;

/** Tasks to complete per day and per week, and the days off that do not break a streak. */
export function GoalsDialog({ goals, onClose }: { goals: Goals; onClose: () => void }) {
  const client = useQueryClient();
  const [daily, setDaily] = useState(String(goals.daily));
  const [weekly, setWeekly] = useState(String(goals.weekly));
  const [daysOff, setDaysOff] = useState(goals.days_off);
  const save = useMutation({
    mutationFn: () => unwrap(api.PUT("/api/v1/settings/goals", { body: { daily: Number(daily), weekly: Number(weekly), days_off: daysOff } })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["tasks", "karma"] });
      onClose();
    },
  });
  const ready = valid(daily) && valid(weekly);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) save.mutate();
  };
  const field = (label: string, value: string, set: (text: string) => void) => (
    <TextField
      label={label}
      value={value}
      onChange={(e) => set(e.target.value)}
      error={!valid(value)}
      helperText={valid(value) ? "0 for no goal" : `A number from 0 to ${MAX}`}
      slotProps={{ htmlInput: { inputMode: "numeric" } }}
    />
  );
  return (
    <Dialog open onClose={onClose} aria-labelledby="goals-title">
      <form onSubmit={submit}>
        <DialogTitle id="goals-title">Goals</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>They count from today on. The first goals you set also count for the past.</DialogContentText>
          <Stack spacing={2}>
            {field("Tasks per day", daily, setDaily)}
            {field("Tasks per week", weekly, setWeekly)}
            <div>
              <Typography variant="body2" id="days-off-label" sx={{ mb: 1 }}>
                Days off (they do not break a streak)
              </Typography>
              <ToggleButtonGroup size="small" value={daysOff} onChange={(_, days: number[]) => setDaysOff(days)} aria-labelledby="days-off-label" sx={{ flexWrap: "wrap" }}>
                {DAYS.map((name, index) => (
                  <ToggleButton key={name} value={index + 1} aria-label={name} sx={{ textTransform: "none", minWidth: 40 }}>
                    {name.slice(0, 2)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </div>
            {save.isError && <Alert severity="error">Not saved: {save.error.message}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={!ready || save.isPending}>
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
