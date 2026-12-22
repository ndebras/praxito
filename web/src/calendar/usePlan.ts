import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Task } from "../api/client";
import { dueFields, patchTask } from "../tasks/Reschedule";
import { useTaskActions } from "../tasks/TaskActions";
import { taskKeys } from "../tasks/useTasks";
import type { CalendarData } from "./entries";

/** Where a block was dropped, in the user's zone, or no day at all; `minutes` when its length changed. */
export type Plan = { day: string | null; time: string | null; minutes?: number };

/** The change that puts a task there. A fixed time stays fixed, in the user's zone. */
export function planPatch(task: Task, { day, time, minutes }: Plan, timeZone: string) {
  return {
    due_date: day,
    due_time: time,
    due_timezone: time && task.due_timezone ? timeZone : null,
    ...(minutes === undefined ? {} : { duration_minutes: minutes }),
  };
}

/** Off the calendar, back to the tasks to plan. A recurring task needs its date: it only loses its time. */
export const unplanned = (task: Task): Plan => ({ day: task.recurrence_rule ? task.due_date : null, time: null });

/** The calendar once the task is there; its later dates wait for the server. */
export function withPlan(data: CalendarData, task: Task, { day, time, minutes }: Plan): CalendarData {
  const planned = { ...task, due_date: day, due_time: time, duration_minutes: minutes ?? task.duration_minutes };
  return {
    ...data,
    tasks: [...data.tasks.filter((t) => t.id !== task.id), planned],
    entries: [...data.entries.filter((e) => e.task_id !== task.id || e.projected || e.deadline), ...(day ? [{ task_id: task.id, day, time, projected: false, deadline: false }] : [])],
  };
}

/** Gives a task a day, a time or a duration from the calendar (VUE-03), with Undo. */
export function usePlan(timeZone: string) {
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  return useMutation({
    mutationFn: ({ task, plan }: { task: Task; plan: Plan }) => patchTask(task, planPatch(task, plan, timeZone)),
    // The block stays where it was dropped; the refetch puts it back if the change was refused.
    onMutate: ({ task, plan }) => {
      void client.cancelQueries({ queryKey: ["tasks", "calendar"] });
      client.setQueriesData<CalendarData>({ queryKey: ["tasks", "calendar"] }, (data) => data && withPlan(data, task, plan));
      client.setQueriesData<Task[]>({ queryKey: ["tasks", "unscheduled"] }, (tasks) => (plan.time ? tasks?.filter((t) => t.id !== task.id) : tasks));
    },
    onSuccess: (_, { task, plan }) =>
      offerUndo(plan.minutes !== undefined ? "Duration changed" : plan.day ? "Task rescheduled" : "Task back in To plan", () =>
        patchTask(task, { ...dueFields(task), due_timezone: task.due_timezone, duration_minutes: task.duration_minutes }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}
