import { Alert } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Project, type Task } from "../api/client";
import { InlineAdd, SectionHeader } from "../sections/SectionHeader";
import { useSectionChange, useSections } from "../sections/sections";
import { useTaskActions } from "../tasks/TaskActions";
import { refreshTasksAndLabels, taskKeys, taskTree } from "../tasks/useTasks";
import { filterTasks, sortTasks, type ViewOptions } from "../views/viewOptions";
import { Board, type BoardColumn, type Drop } from "./Board";
import { siblingIndex } from "./order";

const NO_SECTION = "none";
const DONE = "done";

/**
 * The Inbox or a project as a board (VUE-02): the tasks outside any section, one column
 * per section, and Completed when the view shows completed tasks. Sub-tasks stay in
 * their parent's card, as a counter.
 */
export function ProjectBoard({
  projectId,
  label,
  tasks,
  options,
  onChange,
  today,
  projects,
}: {
  projectId: string;
  label: string;
  tasks: Task[];
  options: ViewOptions;
  onChange: (change: Partial<ViewOptions>) => void;
  today: string;
  projects: Map<string, Project>;
}) {
  const client = useQueryClient();
  const { complete, offerUndo } = useTaskActions();
  const sectionList = useSections(projectId);
  const sections = sectionList.data ?? [];
  const change = useSectionChange();

  const columnOf = (task: Task) => (sections.some((s) => s.id === task.section_id) ? (task.section_id as string) : NO_SECTION);
  const open = tasks.filter((t) => !t.is_completed);
  const shown = taskTree(sortTasks(filterTasks(open, options), options.sort, projects)).filter((t) => t.depth === 0);
  const done = filterTasks(tasks, options)
    .filter((t) => t.is_completed && !t.parent_id)
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
  /** Every open task the API orders in a column, shown or not. */
  const siblings = (column: string) => open.filter((t) => !t.parent_id && columnOf(t) === column).map((t) => t.id);

  const moveTo = (task: Task, column: string, index: number) =>
    unwrap(
      api.POST("/api/v1/tasks/{task_id}/move", {
        params: { path: { task_id: task.id } },
        body: { parent_id: null, index, project_id: projectId, section_id: column === NO_SECTION ? null : column },
      }),
    );
  const setDone = (task: Task, to: boolean) => {
    const params = { params: { path: { task_id: task.id } } };
    return unwrap(to ? api.POST("/api/v1/tasks/{task_id}/complete", params) : api.POST("/api/v1/tasks/{task_id}/reopen", params));
  };
  const move = useMutation({
    mutationFn: async ({ task, from, to, column }: Drop) => {
      // A sorted board has no manual place: the card goes to the end of its section.
      const index = options.sort === "manual" ? siblingIndex(siblings(to), column, task.id) : siblings(to).length;
      if (from === DONE) await setDone(task, false);
      await moveTo(task, to, index);
    },
    onSuccess: (_, { task, from }) =>
      offerUndo(from === DONE ? "Task reopened" : "Task moved", async () => {
        const home = columnOf(task);
        await moveTo(task, home, from === DONE ? siblings(home).length : siblings(home).indexOf(task.id));
        if (from === DONE) await setDone(task, true);
      }),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
  const onDrop = async (drop: Drop) => {
    if (drop.to === DONE) {
      if (drop.from !== DONE) await complete(drop.task);
    } else {
      await move.mutateAsync(drop).catch(() => undefined); // shown below
    }
  };

  const addTo = (sectionId: string | null) => async (text: string) => {
    await unwrap(api.POST("/api/v1/quick-add", { body: { text, project_id: projectId, section_id: sectionId, parse_dates: true } }));
    await refreshTasksAndLabels(client);
  };
  const hidden = { ids: options.hidden, onChange: (ids: string[]) => onChange({ hidden: ids }) };
  const columns: BoardColumn[] = [
    {
      id: NO_SECTION,
      title: "No section",
      canHide: true,
      cards: shown.filter((t) => columnOf(t) === NO_SECTION),
      footer: <InlineAdd suggestLabels label="Add task" placeholder="New task without a section" onSubmit={addTo(null)} />,
    },
    ...sections.map((section, index) => ({
      id: section.id,
      title: section.name,
      header: <SectionHeader section={section} index={index} count={sections.length} column onHide={() => hidden.onChange([...hidden.ids, section.id])} />,
      cards: shown.filter((t) => t.section_id === section.id),
      footer: <InlineAdd suggestLabels label="Add task" placeholder={`New task in ${section.name}`} onSubmit={addTo(section.id)} />,
    })),
    ...(options.showCompleted ? [{ id: DONE, title: "Completed", cards: done }] : []),
  ];

  // Without the sections, every task would flash in the first column.
  if (sectionList.isPending) return null;
  return (
    <>
      {move.isError && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => move.reset()}>
          Not moved: {move.error.message}
        </Alert>
      )}
      <Board
        label={label}
        columns={columns}
        today={today}
        // A sub-task shown without its parent (filtered out) cannot leave it by a drag.
        fixed={(task) => task.parent_id !== null}
        ordered={options.sort === "manual"}
        hidden={hidden}
        onDrop={onDrop}
        end={
          <InlineAdd label="Add section" placeholder="Section name" onSubmit={(name) => change.mutateAsync({ kind: "create", projectId, name })} />
        }
      />
    </>
  );
}
