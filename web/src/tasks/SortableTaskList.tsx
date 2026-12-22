import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import { Alert, Box, List } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import { FoldButton } from "./FoldButton";
import { parentsOf, setFolded, unfoldedRows, useFolded } from "./folding";
import { INDENT_PX, project, withDescendants, type Projection } from "./projection";
import { useSelection } from "../selection/selection";
import { SwipeRow } from "./SwipeRow";
import { useTaskActions } from "./TaskActions";
import { ROW_ACTIONS, TaskRowContent } from "./TaskList";
import { taskKeys, type TaskNode } from "./useTasks";
import { plainTitle } from "./format";

type Props = {
  tasks: TaskNode[];
  today: string;
  label: string;
  projectId: string;
  /** The section these tasks belong to; null for tasks outside any section. */
  sectionId?: string | null;
};

type RowProps = {
  task: TaskNode;
  today: string;
  depth: number;
  dragging: boolean;
  /** Folds the sub-tasks; null when no task of the list has any. */
  fold: { parent: boolean; folded: boolean } | null;
};

function SortableRow({ task, today, depth, dragging, fold }: RowProps) {
  const selecting = useSelection().active;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } = useSortable({ id: task.id, disabled: selecting });
  return (
    <SwipeRow
      task={task}
      today={today}
      ref={setNodeRef}
      divider
      alignItems="flex-start"
      sx={{
        pl: `${depth * INDENT_PX}px`,
        pr: 0,
        py: 0.5,
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: dragging ? 0.6 : 1,
        bgcolor: dragging ? "action.hover" : undefined,
        position: "relative",
        zIndex: dragging ? 1 : undefined,
        "& .drag-handle": { opacity: { xs: 0.6, md: 0 } },
        "&:hover .drag-handle, & .drag-handle:focus-visible": { opacity: 1 },
        ...ROW_ACTIONS,
      }}
    >
      {!selecting && (
      <Box
        ref={setActivatorNodeRef}
        className="drag-handle"
        {...attributes}
        {...listeners}
        aria-label={`Move ${plainTitle(task.content)}`}
        sx={{ cursor: "grab", touchAction: "none", color: "text.secondary", display: "flex", alignItems: "center", mt: 0.75, ml: -0.5, mr: 0.5 }}
      >
        <DragIndicatorIcon fontSize="small" />
      </Box>
      )}
      {fold && <FoldButton task={task} {...fold} />}
      <TaskRowContent task={task} today={today} nested={task.parent_id !== null} />
    </SwipeRow>
  );
}

/**
 * Open tasks of the Inbox or a project, reordered by drag and drop (ORG-07): up and down
 * to change the order, right or left to make a sub-task or take it out.
 */
export function SortableTaskList({ tasks, today, label, projectId, sectionId = null }: Props) {
  const client = useQueryClient();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [offsetX, setOffsetX] = useState(0);

  const { offerUndo } = useTaskActions();
  const moveTo = (id: string, to: Projection) =>
    unwrap(
      api.POST("/api/v1/tasks/{task_id}/move", {
        params: { path: { task_id: id } },
        body: { parent_id: to.parentId, index: to.index, project_id: projectId, section_id: sectionId },
      }),
    );
  const move = useMutation({
    mutationFn: ({ id, to }: { id: string; to: Projection }) => moveTo(id, to),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });

  // While dragging, the task's sub-tasks are hidden: they move with it.
  const hidden = activeId ? withDescendants(tasks, activeId) : new Set<string>();
  hidden.delete(activeId ?? "");
  const folded = useFolded();
  const parents = parentsOf(tasks);
  const items = unfoldedRows(tasks, folded).filter((t) => !hidden.has(t.id));
  const projection = activeId && overId ? project(items, activeId, overId, offsetX) : null;
  // Dropped in a folded task: after the sub-tasks that are not shown.
  const intoFolded = projection?.parentId && folded.has(projection.parentId) && parents.has(projection.parentId) ? projection.parentId : null;
  if (projection && intoFolded) projection.index = tasks.filter((t) => t.parent_id === intoFolded && t.id !== activeId).length;

  const reset = () => {
    setActiveId(null);
    setOverId(null);
    setOffsetX(0);
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setOverId(String(active.id));
  };
  const onDragMove = ({ delta, over }: DragMoveEvent) => {
    setOffsetX(delta.x);
    if (over) setOverId(String(over.id));
  };
  const onDragEnd = ({ active }: DragEndEvent) => {
    const task = tasks.find((t) => t.id === active.id);
    if (task && projection && (projection.parentId !== task.parent_id || overId !== task.id || projection.depth !== task.depth)) {
      const siblings = tasks.filter((t) => t.parent_id === task.parent_id);
      const back: Projection = { parentId: task.parent_id, index: siblings.indexOf(task), depth: task.depth };
      if (intoFolded) setFolded(intoFolded, false);
      move.mutate({ id: task.id, to: projection }, { onSuccess: () => offerUndo("Task moved", () => moveTo(task.id, back)) });
    }
    reset();
  };

  return (
    <>
      {move.isError && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => move.reset()}>
          Not moved: {move.error.message}
        </Alert>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragOver={({ over }) => over && setOverId(String(over.id))}
        onDragEnd={onDragEnd}
        onDragCancel={reset}
      >
        <SortableContext items={items.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          <List aria-label={label} disablePadding>
            {items.map((task) => (
              <SortableRow
                key={task.id}
                task={task}
                today={today}
                dragging={task.id === activeId}
                fold={parents.size > 0 ? { parent: parents.has(task.id), folded: folded.has(task.id) } : null}
                depth={task.id === activeId && projection ? projection.depth : task.depth}
              />
            ))}
          </List>
        </SortableContext>
      </DndContext>
    </>
  );
}
