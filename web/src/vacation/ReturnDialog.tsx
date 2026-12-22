import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, List, ListItem, ListItemButton, ListItemIcon, ListItemText, MenuItem, Stack, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useProjects } from "../app/projects";
import { quickDates, shortDay, plainTitle } from "../tasks/format";
import { useTaskActions } from "../tasks/TaskActions";
import { taskKeys } from "../tasks/useTasks";
import type { Return } from "./vacation";

type Operation = components["schemas"]["TaskOperation"];

const OTHER = "other";
const count = (n: number) => `${n} task${n === 1 ? "" : "s"}`;
const send = (operations: Operation[]) => unwrap(api.POST("/api/v1/tasks/batch", { body: { operations } }));

/**
 * The tasks that were due during a vacation, to move together to a new date. Those moved leave
 * the list, so that the rest can go to another day.
 */
export function ReturnDialog({ back, today, onClose }: { back: Return; today: string; onClose: () => void }) {
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  const projects = useProjects().data;
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [choice, setChoice] = useState(today);
  const [other, setOther] = useState("");
  const date = choice === OTHER ? other : choice;
  const chosen = back.tasks.filter((t) => !left.has(t.id));
  // "This weekend" is today on a Saturday: one line per date.
  const dates = quickDates(today).filter((d, i, all) => all.findIndex((e) => e.date === d.date) === i);
  const refresh = () => client.invalidateQueries({ queryKey: taskKeys.all });

  const move = useMutation({
    mutationFn: () => send(chosen.map((t) => ({ task_id: t.id, action: "update", changes: { due_date: date } }) as Operation)),
    onSuccess: ({ undo }) => {
      offerUndo(`${count(chosen.length)} moved to ${shortDay(date)}`, () => send(undo));
      if (chosen.length === back.tasks.length) onClose();
      setLeft(new Set());
    },
    onSettled: refresh,
  });
  const leave = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/vacation/reviewed")),
    onSuccess: onClose,
    onSettled: refresh,
  });
  const toggle = (id: string) => {
    const next = new Set(left);
    if (!next.delete(id)) next.add(id);
    setLeft(next);
  };
  const error = move.error ?? leave.error;
  const busy = move.isPending || leave.isPending;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="return-title">
      <DialogTitle id="return-title">Back from vacation</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Due between {shortDay(back.start)} and {shortDay(back.end)}. Move them together, or a few at a time.
        </DialogContentText>
        <List dense aria-label="Tasks due during the vacation">
          {back.tasks.map((task) => (
            <ListItem key={task.id} disablePadding>
              <ListItemButton role="checkbox" aria-checked={!left.has(task.id)} aria-label={plainTitle(task.content)} onClick={() => toggle(task.id)} sx={{ px: 0 }}>
                <ListItemIcon sx={{ minWidth: 0 }}>
                  <Checkbox edge="start" tabIndex={-1} disableRipple checked={!left.has(task.id)} slotProps={{ input: { "aria-hidden": true } }} />
                </ListItemIcon>
                <ListItemText
                  primary={plainTitle(task.content)}
                  secondary={[task.due_date && shortDay(task.due_date), projects?.find((p) => p.id === task.project_id)?.name].filter(Boolean).join(" · ")}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItemButton>
            </ListItem>
          ))}
        </List>
        <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
          <TextField select size="small" label="New date" value={choice} onChange={(e) => setChoice(e.target.value)} sx={{ minWidth: 200 }}>
            {dates.map((d) => (
              <MenuItem key={d.date} value={d.date}>
                {d.label} ({shortDay(d.date)})
              </MenuItem>
            ))}
            <MenuItem value={OTHER}>Another day…</MenuItem>
          </TextField>
          {choice === OTHER && <TextField type="date" size="small" label="Day" value={other} onChange={(e) => setOther(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />}
        </Stack>
        {error && <Alert severity="error" sx={{ mt: 2 }}>Not saved: {error.message}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => leave.mutate()} disabled={busy}>
          Leave them overdue
        </Button>
        <Button variant="contained" onClick={() => move.mutate()} disabled={busy || !date || chosen.length === 0}>
          Move {count(chosen.length)}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
