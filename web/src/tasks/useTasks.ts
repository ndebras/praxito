import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, unwrap, type Task } from "../api/client";

/** What a calendar shows: every task, one project or the tasks a filter finds. */
export type CalendarSource = { projectId?: string; query?: string };
type CalendarRequest = CalendarSource & { start: string; days: number; completed: boolean };

/** Every query showing tasks starts with "tasks", so one invalidation refreshes them all. */
export const taskKeys = {
  all: ["tasks"] as const,
  inbox: (completed = false) => ["tasks", "inbox", completed] as const,
  today: (completed = false) => ["tasks", "today", completed] as const,
  upcoming: (start: string, days: number) => ["tasks", "upcoming", start, days] as const,
  calendar: (request: CalendarRequest) => ["tasks", "calendar", request] as const,
  unscheduled: (source: CalendarSource) => ["tasks", "unscheduled", source] as const,
  project: (id: string, completed = false) => ["tasks", "project", id, completed] as const,
  detail: (id: string) => ["tasks", "detail", id] as const,
  trash: ["tasks", "trash"] as const,
};

/**
 * After a task is added or its labels change: refreshes the tasks, and the labels, as a new
 * name (`@name` in a quick add sentence) creates its label. Resolves once the tasks are up to date.
 */
export function refreshTasksAndLabels(client: QueryClient): Promise<void> {
  void client.invalidateQueries({ queryKey: ["labels"] });
  return client.invalidateQueries({ queryKey: taskKeys.all });
}

export const fetchInbox = (completed = false) =>
  unwrap(api.GET("/api/v1/views/inbox", { params: { query: { include_completed: completed } } }));
export const fetchToday = (completed = false) =>
  unwrap(api.GET("/api/v1/views/today", { params: { query: { include_completed: completed } } }));
export const fetchUpcoming = (start: string, days: number) =>
  unwrap(api.GET("/api/v1/views/upcoming", { params: { query: { start, days } } }));
export const fetchCalendar = ({ start, days, projectId, query, completed }: CalendarRequest) =>
  unwrap(api.GET("/api/v1/views/calendar", { params: { query: { start, days, project_id: projectId, query, include_completed: completed } } }));
export const fetchUnscheduled = ({ projectId, query }: CalendarSource) =>
  unwrap(api.GET("/api/v1/views/unscheduled", { params: { query: { project_id: projectId, query } } }));
export const fetchProjectTasks = (id: string, completed = false) =>
  unwrap(api.GET("/api/v1/projects/{project_id}/tasks", { params: { path: { project_id: id }, query: { include_completed: completed } } }));

/** Completes or reopens a task, then refreshes every task list. */
export function useSetCompleted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ task, completed }: { task: Task; completed: boolean }) => {
      const params = { params: { path: { task_id: task.id } } };
      return unwrap(
        completed
          ? api.POST("/api/v1/tasks/{task_id}/complete", params)
          : api.POST("/api/v1/tasks/{task_id}/reopen", params),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** Moves a task to the trash or takes it out, then refreshes every task list. */
export function useSetDeleted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ task, deleted }: { task: Task; deleted: boolean }) => {
      const params = { params: { path: { task_id: task.id } } };
      if (deleted) await unwrap(api.DELETE("/api/v1/tasks/{task_id}", params));
      else await unwrap(api.POST("/api/v1/tasks/{task_id}/restore", params));
    },
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export const fetchTrash = () => unwrap(api.GET("/api/v1/views/trash"));

export type TaskNode = Task & { depth: number };

/** Puts sub-tasks under their parent (manual order); orphans stay at the top level. */
export function taskTree(tasks: Task[]): TaskNode[] {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string | null, Task[]>();
  for (const task of tasks) {
    const parent = task.parent_id && ids.has(task.parent_id) ? task.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), task]);
  }
  const result: TaskNode[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const task of children.get(parent) ?? []) {
      result.push({ ...task, depth });
      visit(task.id, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}
