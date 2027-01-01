import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import { isWaiting } from "../offline/queue";
import { useTaskActions } from "../tasks/TaskActions";
import { refreshTasksAndLabels, type CalendarSource } from "../tasks/useTasks";
import type { ViewOptions } from "../views/viewOptions";
import type { Slot } from "./entries";

/**
 * The sentence with the priority and the label the view is limited to, unless it says
 * otherwise: a task added in a view stays in it.
 */
export function inContext(text: string, { priority, label }: Pick<ViewOptions, "priority" | "label">, query = ""): string {
  const only = /^@\S+$/.exec(query.trim())?.[0];
  const words = [
    priority !== null && !/(^|\s)p[1-4](?=\s|$)/i.test(text) ? `p${priority}` : null,
    ...new Set([label === null ? null : `@${label}`, only]),
  ];
  return [text, ...words.filter((word) => word && !text.includes(word))].join(" ");
}

/** Adds a task from the calendar: a click picks its day and time, its title is a quick add sentence. */
export function useDraft({ projectId, query }: CalendarSource, options: Pick<ViewOptions, "priority" | "label">) {
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  const [slot, setSlot] = useState<Slot | null>(null);
  const close = (closed: Slot) => setSlot((current) => (current === closed ? null : current));
  const create = useMutation({
    mutationFn: ({ slot: { day, time }, text }: { slot: Slot; text: string }) =>
      unwrap(api.POST("/api/v1/quick-add", { body: { text: inContext(text, options, query), parse_dates: true, project_id: projectId ?? null, due_date: day, due_time: time } })),
    onSuccess: async (task, { slot: added }) => {
      if (!isWaiting(task)) offerUndo("Task added", () => unwrap(api.DELETE("/api/v1/tasks/{task_id}", { params: { path: { task_id: task.id } } })));
      // The block being typed gives way to the task's own.
      await refreshTasksAndLabels(client);
      close(added);
    },
  });
  return { slot, open: setSlot, close, create };
}
