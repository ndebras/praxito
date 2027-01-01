import { DndContext, PointerSensor, useDraggable, useSensor, useSensors } from "@dnd-kit/core";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import FlagOutlinedIcon from "@mui/icons-material/FlagOutlined";
import TimerOutlinedIcon from "@mui/icons-material/TimerOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import EventIcon from "@mui/icons-material/Event";
import LocalOfferOutlinedIcon from "@mui/icons-material/LocalOfferOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import RepeatIcon from "@mui/icons-material/Repeat";
import { Box, ButtonBase, Checkbox, List, Stack, Typography } from "@mui/material";
import { useMemo } from "react";
import type { Project, Task } from "../api/client";
import { dayLabel, deadlineState, dueLabel, durationLabel, isOverdue, priorityColor, plainTitle } from "./format";
import { firstLine, ticked } from "../markdown/doc";
import { NotSent } from "../offline/NotSent";
import { usePending } from "../offline/queue";
import { FoldButton } from "./FoldButton";
import { parentsOf, unfoldedRows, useFolded } from "./folding";
import { INDENT_PX } from "./projection";
import { Markdown } from "./Markdown";
import { RescheduleButton } from "./Reschedule";
import { useSidebarDrop } from "./sidebarDrop";
import { SwipeRow } from "./SwipeRow";
import { useTaskActions } from "./TaskActions";
import { TickedBar } from "./TickedBar";
import { useOpenTask } from "./TaskDetail";
import SubdirectoryArrowRightIcon from "@mui/icons-material/SubdirectoryArrowRight";
import { SELECTABLE, useSelection, useSelectOnClick } from "../selection/selection";
import { taskTree, type TaskNode } from "./useTasks";

type Props = {
  tasks: (Task | TaskNode)[];
  today: string;
  /** Shown under each task when the list mixes projects (Today). */
  projects?: Map<string, Project>;
  label: string;
};

function Meta({ task, today, project, nested }: { task: Task; today: string; project?: Project; nested?: boolean }) {
  const due = dueLabel(task, today);
  const boxes = useMemo(() => ticked(task.description), [task.description]);
  const items = usePending(task.id) ? [<NotSent key="not-sent" taskId={task.id} />] : [];
  // A sub-task shown without its parent says which task it belongs to.
  if (task.parent_content && !nested) {
    items.push(
      <Box component="span" key="parent" aria-label={`Sub-task of ${plainTitle(task.parent_content)}`} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, minWidth: 0 }}>
        <SubdirectoryArrowRightIcon sx={{ fontSize: 14 }} />
        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 200 }}>
          {plainTitle(task.parent_content)}
        </Box>
      </Box>,
    );
  }
  if (due) {
    items.push(
      <Box component="span" key="due" sx={{ color: isOverdue(task, today) ? "error.main" : "success.main", display: "inline-flex", alignItems: "center", gap: 0.5 }}>
        {task.recurrence_rule ? <RepeatIcon sx={{ fontSize: 14 }} aria-label="Recurring" /> : <EventIcon sx={{ fontSize: 14 }} />}
        {due}
      </Box>,
    );
  }
  const deadline = deadlineState(task, today);
  if (task.deadline_date) {
    items.push(
      <Box
        component="span"
        key="deadline"
        aria-label={`Deadline ${dayLabel(task.deadline_date, today)}${deadline === "past" ? ", passed" : ""}`}
        sx={{ color: deadline === "past" ? "error.main" : deadline === "soon" ? "warning.main" : undefined, display: "inline-flex", alignItems: "center", gap: 0.5, fontWeight: deadline ? 600 : undefined }}
      >
        <FlagOutlinedIcon sx={{ fontSize: 14 }} />
        {dayLabel(task.deadline_date, today)}
      </Box>,
    );
  }
  if (task.duration_minutes) {
    items.push(
      <Box component="span" key="duration" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
        <TimerOutlinedIcon sx={{ fontSize: 14 }} />
        {durationLabel(task.duration_minutes)}
      </Box>,
    );
  }
  if (boxes) items.push(<TickedBar key="boxes" {...boxes} />);
  if (task.subtasks) {
    items.push(
      <Box component="span" key="subtasks" aria-label={`${task.subtasks.completed} of ${task.subtasks.total} sub-tasks done`} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
        <AccountTreeOutlinedIcon sx={{ fontSize: 14 }} />
        {task.subtasks.completed}/{task.subtasks.total}
      </Box>,
    );
  }
  if (task.comment_count) {
    items.push(
      <Box component="span" key="comments" aria-label={`${task.comment_count} comment${task.comment_count === 1 ? "" : "s"}`} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
        <ChatBubbleOutlineIcon sx={{ fontSize: 14 }} />
        {task.comment_count}
      </Box>,
    );
  }
  for (const label of task.labels) {
    items.push(
      <Box component="span" key={`label-${label}`} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
        <LocalOfferOutlinedIcon sx={{ fontSize: 14 }} />
        {label}
      </Box>,
    );
  }
  if (project) items.push(<Box component="span" key="project" sx={{ ml: "auto" }}>{project.is_inbox ? "Inbox" : project.name}</Box>);
  if (items.length === 0) return null;
  return (
    <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", typography: "caption", color: "text.secondary", mt: 0.25 }}>
      {items}
    </Stack>
  );
}

/** Row buttons show on hover or focus with a mouse, always on touch screens. */
export const ROW_ACTIONS = {
  "& .row-action": { opacity: { xs: 0.7, md: 0 } },
  "&:hover .row-action, & .row-action:focus-visible, & .row-action[aria-expanded]": { opacity: 1 },
} as const;

/** Completes or reopens a task; while selecting, selects it instead. */
export function TaskCheckbox({ task }: { task: Task }) {
  const { complete, reopen, completingId } = useTaskActions();
  const pending = completingId === task.id;
  const selection = useSelection();
  const select = useSelectOnClick(task);
  if (selection.active) {
    return (
      <Checkbox
        checked={selection.ids.has(task.id)}
        disabled={task.is_completed}
        onClick={select}
        slotProps={{ input: { "aria-label": `Select ${plainTitle(task.content)}` } }}
        sx={{ ml: -1, mt: -0.5 }}
      />
    );
  }
  return (
    <Checkbox
      checked={pending || task.is_completed}
      disabled={pending}
      onChange={() => (task.is_completed ? reopen(task) : complete(task))}
      icon={<RadioButtonUncheckedIcon />}
      checkedIcon={<CheckCircleIcon />}
      slotProps={{ input: { "aria-label": `${task.is_completed ? "Reopen" : "Complete"} ${plainTitle(task.content)}` } }}
      sx={{ color: priorityColor(task.priority), "&.Mui-checked": { color: priorityColor(task.priority) }, ml: -1, mt: -0.5 }}
    />
  );
}

/** Checkbox and title of one task; the row around it is up to the list. */
export function TaskRowContent({ task, today, project, nested }: { task: Task; today: string; project?: Project; nested?: boolean }) {
  const [, openTask] = useOpenTask();
  const selection = useSelection();
  const select = useSelectOnClick(task);
  const selectable = { [SELECTABLE]: task.is_completed ? undefined : task.id };
  return (
    <>
      <TaskCheckbox task={task} />
      <ButtonBase
        {...selectable}
        onClick={(event) => select(event) || openTask(task.id)}
        aria-label={`Open ${plainTitle(task.content)}`}
        sx={{ display: "block", textAlign: "left", minWidth: 0, flexGrow: 1, pt: 0.5, pb: 0.25, borderRadius: 1 }}
      >
        <Typography sx={{ overflowWrap: "anywhere", ...(task.is_completed && { textDecoration: "line-through", color: "text.secondary" }) }}>
          <Markdown text={task.content} links={false} />
          <Box component="span" sx={{ ml: 1, typography: "caption", color: "text.secondary", whiteSpace: "nowrap", display: "inline-block", textDecoration: "none" }}>
            {task.ref}
          </Box>
        </Typography>
        {task.description && (
          <Typography variant="body2" color="text.secondary" noWrap>
            <Markdown text={firstLine(task.description)} links={false} />
          </Typography>
        )}
        <Meta task={task} today={today} project={project} nested={nested} />
      </ButtonBase>
      {!selection.active && <RescheduleButton task={task} today={today} />}
    </>
  );
}

/** Drags a task onto a project of the sidebar, in the margin of its row; on phones, the sidebar is closed. */
function ProjectHandle({ task, left }: { task: Task; left: number }) {
  const { listeners, setNodeRef } = useDraggable({ id: task.id });
  return (
    <Box
      ref={setNodeRef}
      className="drag-handle"
      {...listeners}
      // The Project field of the task panel does the same with the keyboard.
      aria-hidden
      title="Drag to a project"
      data-testid={`drag-${task.id}`}
      sx={{ position: "absolute", left, top: 12, width: 20, cursor: "grab", touchAction: "none", color: "text.secondary", display: { xs: "none", md: "flex" } }}
    >
      <DragIndicatorIcon fontSize="small" />
    </Box>
  );
}

export function TaskList({ tasks, today, projects, label }: Props) {
  // Lists in date or query order (Today, Upcoming, filters) put sub-tasks under their
  // parent when both are shown; the order of the rest is kept.
  const all: TaskNode[] = tasks.some((t) => "depth" in t) ? (tasks as TaskNode[]) : taskTree(tasks);
  const folded = useFolded();
  const parents = parentsOf(all);
  const rows = unfoldedRows(all, folded);
  const selection = useSelection();
  const sidebar = useSidebarDrop({ alwaysShown: true });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  return (
    <DndContext
      sensors={sensors}
      autoScroll={false}
      onDragStart={(event) => sidebar.onStart(rows.find((t) => t.id === event.active.id), event)}
      onDragEnd={() => void sidebar.onDrop()}
      onDragCancel={sidebar.onCancel}
    >
      <List aria-label={label} disablePadding>
        {rows.map((task) => {
          const depth = task.depth ?? 0;
          return (
            <SwipeRow
              key={task.id}
              task={task}
              today={today}
              divider
              alignItems="flex-start"
              sx={{
                pl: depth * 4,
                pr: 0,
                py: 0.5,
                position: "relative",
                "& .drag-handle": { opacity: selection.active ? 0.6 : 0 },
                "&:hover .drag-handle": { opacity: 1 },
                ...ROW_ACTIONS,
              }}
            >
              {(!selection.active || selection.ids.has(task.id)) && !task.is_completed && <ProjectHandle task={task} left={depth * INDENT_PX - 20} />}
              {parents.size > 0 && <FoldButton task={task} parent={parents.has(task.id)} folded={folded.has(task.id)} />}
              <TaskRowContent task={task} today={today} project={projects?.get(task.project_id)} nested={depth > 0} />
            </SwipeRow>
          );
        })}
      </List>
    </DndContext>
  );
}
