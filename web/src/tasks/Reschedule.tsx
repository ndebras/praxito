import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import { IconButton, ListItemText, Menu, MenuItem } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap, type Task } from "../api/client";
import { quickDates, shortDay, plainTitle } from "./format";
import { useTaskActions } from "./TaskActions";
import { taskKeys } from "./useTasks";

type DuePatch = { due_date: string | null; due_time?: null; recurrence_rule?: null };

export function patchTask(task: Task, body: Record<string, unknown>) {
  return unwrap(api.PATCH("/api/v1/tasks/{task_id}", { params: { path: { task_id: task.id } }, body: body as never }));
}

/** The date of a task and all that goes with it, to put them back. */
export function dueFields(task: Task) {
  return {
    due_date: task.due_date,
    due_time: task.due_time,
    recurrence_text: task.recurrence_text,
    recurrence_rule: task.recurrence_rule,
    recurrence_from_completion: task.recurrence_from_completion,
    recurrence_until: task.recurrence_until,
  };
}

/** Gives a task a new date in two clicks, with Undo (PLA-05). */
export function useReschedule() {
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  return useMutation({
    mutationFn: ({ task, patch }: { task: Task; patch: DuePatch }) => patchTask(task, patch),
    onSuccess: (_, { task }) => {
      offerUndo("Task rescheduled", () => patchTask(task, dueFields(task)));
    },
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** Calendar button of a task row: today, tomorrow, this weekend, next week, no date. */
export function RescheduleButton({ task, today }: { task: Task; today: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const reschedule = useReschedule();
  const choose = (patch: DuePatch) => {
    setAnchor(null);
    reschedule.mutate({ task, patch });
  };
  return (
    <>
      <IconButton
        className="row-action"
        size="small"
        aria-label={`Reschedule ${plainTitle(task.content)}`}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ alignSelf: "flex-start", mt: 0.25, color: "text.secondary" }}
      >
        <EventOutlinedIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {quickDates(today).map(({ label, date }) => (
          <MenuItem key={label} onClick={() => choose({ due_date: date })}>
            <ListItemText primary={label} secondary={shortDay(date)} />
          </MenuItem>
        ))}
        <MenuItem onClick={() => choose({ due_date: null, due_time: null, recurrence_rule: null })}>
          <ListItemText primary="No date" />
        </MenuItem>
      </Menu>
    </>
  );
}
