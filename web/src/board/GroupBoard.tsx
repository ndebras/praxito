import CircleIcon from "@mui/icons-material/Circle";
import { Alert } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Project, type Task } from "../api/client";
import { useLabels } from "../filters/filters";
import { priorityColor } from "../tasks/format";
import { dueFields, patchTask } from "../tasks/Reschedule";
import { useTaskActions } from "../tasks/TaskActions";
import { taskKeys } from "../tasks/useTasks";
import { filterTasks, sortTasks, type BoardKey, type ViewOptions } from "../views/viewOptions";
import { Board, type BoardColumn, type Drop } from "./Board";
import { boardCards, columnsOf, dropPatch, groupColumns, weekFrom } from "./groups";

const DONE = "done";

/**
 * Tasks of any view as a board by priority, date or label (VUE-02): dragging a card
 * changes that field. The order in a column is the view's.
 */
export function GroupBoard({
  label,
  tasks,
  by,
  options,
  onChange,
  today,
  days = weekFrom(today),
  projects,
  above,
}: {
  label: string;
  tasks: Task[];
  by: BoardKey;
  options: ViewOptions;
  onChange: (change: Partial<ViewOptions>) => void;
  today: string;
  /** The days with a column, by date. */
  days?: string[];
  projects: Map<string, Project>;
  above?: number;
}) {
  const client = useQueryClient();
  const { complete, offerUndo } = useTaskActions();
  // With the tasks' own labels: a label just created may not be in the list yet.
  const known = useLabels();
  const labels = [...new Set([...(known.data ?? []).map((l) => l.name), ...tasks.flatMap((t) => t.labels)])];
  const context = { today, labels, days };

  // A task found by several parts of a filter shows once.
  const unique = [...new Map(tasks.map((t) => [t.id, t])).values()];
  const shown = sortTasks(filterTasks(unique, { ...options, showCompleted: true }), options.sort, projects);
  const open = shown.filter((t) => !t.is_completed);
  const done = shown.filter((t) => t.is_completed);
  const cards = boardCards(open, by, context);

  const setDone = (task: Task, to: boolean) => {
    const params = { params: { path: { task_id: task.id } } };
    return unwrap(to ? api.POST("/api/v1/tasks/{task_id}/complete", params) : api.POST("/api/v1/tasks/{task_id}/reopen", params));
  };
  const move = useMutation({
    mutationFn: async ({ task, from, to }: Drop) => {
      if (from === DONE) await setDone(task, false);
      await patchTask(task, dropPatch(task, by, from === DONE ? null : from, to));
    },
    onSuccess: (_, { task, from }) =>
      offerUndo(from === DONE ? "Task reopened" : "Task moved", async () => {
        await patchTask(task, by === "date" ? dueFields(task) : { [by === "label" ? "labels" : "priority"]: by === "label" ? task.labels : task.priority });
        if (from === DONE) await setDone(task, true);
      }),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
  const onDrop = async (drop: Drop) => {
    if (drop.to === DONE) await complete(drop.task);
    else await move.mutateAsync(drop).catch(() => undefined); // shown below
  };

  const columns: BoardColumn[] = groupColumns(by, open, context).map((column) => ({
    ...column,
    icon: by === "priority" && <CircleIcon sx={{ fontSize: 12, color: priorityColor(Number(column.id) || 4) }} />,
    cards: cards.filter((t) => columnsOf(t, by, context).includes(column.id)),
  }));
  if (options.showCompleted || done.length > 0) columns.push({ id: DONE, title: "Completed", cards: done });

  // Columns that came later would leave a phone scrolled past them, on the one it showed.
  if (by === "label" && known.isPending) return null;
  return (
    <>
      {move.isError && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => move.reset()}>
          Not moved: {move.error.message}
        </Alert>
      )}
      <Board
        key={by}
        label={label}
        columns={columns}
        today={today}
        projects={projects}
        hidden={{ ids: options.hidden, onChange: (hidden) => onChange({ hidden }) }}
        onDrop={onDrop}
        above={above}
      />
    </>
  );
}
