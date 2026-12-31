import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, type SortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import { Box, Button, IconButton, List, Menu, MenuItem, Paper, Stack, Typography, useMediaQuery, type Theme } from "@mui/material";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import type { Project, Task } from "../api/client";
import { BULK_BAR_HEIGHT } from "../selection/BulkBar";
import { useSelection } from "../selection/selection";
import { overSidebar, useSidebarDrop } from "../tasks/sidebarDrop";
import { ROW_ACTIONS, TaskRowContent } from "../tasks/TaskList";
import { boardKeyboardCoordinates, COLUMN } from "./keyboard";
import { columnOf, moveCard, type BoardOrder } from "./order";
import { plainTitle } from "../tasks/format";

export type BoardColumn = {
  id: string;
  title: string;
  /** Before the title. */
  icon?: ReactNode;
  /** Replaces the title and its menu; hiding the column is then up to it. */
  header?: ReactNode;
  footer?: ReactNode;
  cards: Task[];
  /** Cards leave it but none can be dropped in it. */
  noDrop?: boolean;
  /** The column's menu can hide it. */
  canHide?: boolean;
};

/** Ids of the hidden columns, and how to change them. */
export type HiddenColumns = { ids: string[]; onChange: (ids: string[]) => void };

/** A card dropped in a new place; `column` lists the tasks of the `to` column, it included. */
export type Drop = { task: Task; from: string; to: string; column: string[] };

/** A task can be in several columns (labels): a card is a task in a column. */
const cardId = (column: string, task: Task) => `${task.id}@${column}`;
const taskId = (card: UniqueIdentifier) => String(card).split("@")[0];
const isColumn = (id: UniqueIdentifier) => String(id).startsWith(COLUMN);

/** Under the pointer, the card rather than its column; else (keyboard, gaps) the closest, and none over the sidebar. */
const collisions: CollisionDetection = (args) => {
  if (overSidebar()) return [];
  const under = pointerWithin(args);
  if (under.length === 0) return closestCorners(args).slice(0, 1);
  return [under.find((hit) => !isColumn(hit.id)) ?? under[0]];
};

/** While selecting, cards only go to the sidebar. */
const nowhere: CollisionDetection = () => [];
/** A finger held on a card that moved less than this, in pixels, selects it. */
const STILL = 6;

type CardProps = { task: Task; today: string; project?: Project };

function CardContent({ task, today, project, handle }: CardProps & { handle?: ReactNode }) {
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", pl: 1.5, pr: 0.5, py: 0.5 }}>
      <TaskRowContent task={task} today={today} project={project} />
      {handle}
    </Box>
  );
}

function Card({ id, task, today, project, fixed }: CardProps & { id: string; fixed: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: { draggable: fixed },
  });
  // The whole card drags with a mouse or a long press. Events of the card's menus also
  // reach it, as React bubbles them out of their portal: those must not start a drag.
  const inside = Object.fromEntries(
    Object.entries(listeners ?? {}).map(([name, listener]) => [
      name,
      (event: SyntheticEvent) => event.currentTarget.contains(event.target as Node) && listener(event),
    ]),
  );
  return (
    <Paper
      component="li"
      variant="outlined"
      ref={setNodeRef}
      {...inside}
      sx={{
        listStyle: "none",
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        cursor: fixed ? undefined : "grab",
        touchAction: "manipulation",
        WebkitTouchCallout: "none",
        userSelect: "none",
        "& .drag-handle": { opacity: 0 },
        "& .drag-handle:focus-visible": { opacity: 1 },
        ...ROW_ACTIONS,
      }}
    >
      <CardContent
        task={task}
        today={today}
        project={project}
        handle={
          !fixed && (
            // For the keyboard: Space picks the card up, the arrows move it.
            <Box
              ref={setActivatorNodeRef}
              className="drag-handle"
              {...attributes}
              aria-label={`Move ${plainTitle(task.content)}`}
              sx={{ color: "text.secondary", display: "flex", mt: 0.75, width: 0, overflow: "hidden", "&:focus-visible": { width: "auto" } }}
            >
              <DragIndicatorIcon fontSize="small" />
            </Box>
          )
        }
      />
    </Paper>
  );
}

function ColumnHeader({ column, onHide }: { column: BoardColumn; onHide?: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <Stack direction="row" sx={{ alignItems: "center", gap: 1, pl: 0.5, minHeight: 30 }}>
      {column.icon}
      <Typography variant="subtitle1" component="h2" noWrap sx={{ fontWeight: 700, flexGrow: 1 }}>
        {column.title}
      </Typography>
      {onHide && column.canHide && (
        <>
          <IconButton size="small" aria-label={`Actions for column ${column.title}`} onClick={(e) => setAnchor(e.currentTarget)}>
            <MoreHorizIcon fontSize="small" />
          </IconButton>
          <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
            <MenuItem
              onClick={() => {
                setAnchor(null);
                onHide();
              }}
            >
              Hide column
            </MenuItem>
          </Menu>
        </>
      )}
    </Stack>
  );
}

const noShift: SortingStrategy = () => null;

function Column({
  column,
  cards,
  today,
  projects,
  fixed,
  ordered,
  onHide,
}: {
  column: BoardColumn;
  cards: { id: string; task: Task }[];
  today: string;
  projects?: Map<string, Project>;
  fixed: (task: Task) => boolean;
  ordered: boolean;
  onHide?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: COLUMN + column.id });
  return (
    <Box
      component="section"
      aria-label={column.title}
      ref={setNodeRef}
      sx={{
        width: { xs: "82vw", sm: 300 },
        flexShrink: 0,
        scrollSnapAlign: "start",
        display: "flex",
        flexDirection: "column",
        maxHeight: "100%",
        borderRadius: 2,
        bgcolor: isOver && !column.noDrop ? "action.selected" : "action.hover",
        p: 1,
      }}
    >
      {column.header ?? <ColumnHeader column={column} onHide={onHide} />}
      <SortableContext items={cards.map((c) => c.id)} strategy={ordered ? verticalListSortingStrategy : noShift}>
        <List
          aria-label={`${column.title} tasks`}
          disablePadding
          sx={{ display: "flex", flexDirection: "column", gap: 1, overflowY: "auto", minHeight: 48, flexShrink: 1, py: 1 }}
        >
          {cards.map(({ id, task }) => (
            <Card key={id} id={id} task={task} today={today} project={projects?.get(task.project_id)} fixed={fixed(task)} />
          ))}
        </List>
      </SortableContext>
      {column.footer}
    </Box>
  );
}

/**
 * Tasks as cards in columns (VUE-02), dragged from one to another. `onDrop` saves the
 * move; the board keeps the card where it was dropped until that settles, then shows
 * the `columns` it is given again. Dropped on a project of the sidebar, it moves there.
 */
export function Board({
  label,
  columns: all,
  today,
  projects,
  fixed = () => false,
  ordered = false,
  hidden,
  onDrop,
  end,
  above = 0,
}: {
  label: string;
  columns: BoardColumn[];
  today: string;
  /** Shown on the cards when the board mixes projects. */
  projects?: Map<string, Project>;
  /** Cards that cannot be dragged. */
  fixed?: (task: Task) => boolean;
  /** Cards can be put in order within a column. */
  ordered?: boolean;
  /** Without it, every column shows. */
  hidden?: HiddenColumns;
  onDrop: (drop: Drop) => Promise<unknown>;
  /** After the last column. */
  end?: ReactNode;
  /** Height in pixels of what the page shows between its view bar and the board. */
  above?: number;
}) {
  const selection = useSelection();
  const selecting = selection.active;
  const wide = useMediaQuery((theme: Theme) => theme.breakpoints.up("md"));
  const covered = above + (selecting ? BULK_BAR_HEIGHT : 0);
  const columns = all.filter((c) => !hidden?.ids.includes(c.id));
  const away = all.filter((c) => hidden?.ids.includes(c.id));
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const sidebar = useSidebarDrop();
  const [moved, setMoved] = useState<BoardOrder | null>(null);

  const saved: BoardOrder = Object.fromEntries(columns.map((c) => [c.id, c.cards.map((t) => cardId(c.id, t))]));
  const order = moved ?? saved;
  const tasks = new Map(columns.flatMap((c) => c.cards.map((t) => [cardId(c.id, t), t] as const)));
  const active = activeId ? tasks.get(activeId) : undefined;

  const target = (id: UniqueIdentifier) => {
    if (isColumn(id)) return { column: String(id).slice(COLUMN.length) };
    const column = columnOf(order, String(id));
    return column === undefined ? null : { column, card: String(id) };
  };
  const refuses = (column: string) => columns.some((c) => c.id === column && c.noDrop);
  const reset = () => {
    setActiveId(null);
    setMoved(null);
  };
  // Between columns the card moves while it is dragged, to show where it would land.
  const onDragOver = ({ active: card, over }: DragOverEvent) => {
    // Over the sidebar, it goes back to where it was.
    if (!over) return setMoved(null);
    const to = target(over.id);
    if (!to || to.column === columnOf(order, String(card.id))) return;
    // Over a column that takes no card, it goes back to where it was.
    setMoved(refuses(to.column) ? null : moveCard(order, String(card.id), to));
  };
  const onDragEnd = ({ active: card, over, delta, activatorEvent }: DragEndEvent) => {
    if (sidebar.onDrop()) return reset();
    const held = tasks.get(String(card.id));
    if ("touches" in activatorEvent && !selecting && held && !held.is_completed && Math.hypot(delta.x, delta.y) < STILL) {
      selection.toggle(held.id);
      return reset();
    }
    const id = String(card.id);
    const task = tasks.get(id);
    const from = columnOf(saved, id);
    const to = over && target(over.id);
    if (!to || refuses(to.column)) return reset();
    const final = ordered || to.column !== columnOf(order, id) ? moveCard(order, id, to) : order;
    const column = columnOf(final, id);
    if (!task || from === undefined || column === undefined || (from === column && final[column].join() === saved[column].join())) {
      return reset();
    }
    setActiveId(null);
    setMoved(final);
    void onDrop({ task, from, to: column, column: final[column].map(taskId) }).finally(() => setMoved(null));
  };

  const name = (id: UniqueIdentifier) => plainTitle(tasks.get(String(id))?.content ?? "");
  const place = (id: UniqueIdentifier) => columns.find((c) => c.id === target(id)?.column)?.title ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active: card }) => `Picked up ${name(card.id)}.`,
    onDragOver: ({ active: card, over }) => (over ? `${name(card.id)} is over ${place(over.id)}.` : undefined),
    onDragEnd: ({ active: card, over }) => (over ? `${name(card.id)} dropped in ${place(over.id)}.` : `${name(card.id)} not moved.`),
    onDragCancel: ({ active: card }) => `${name(card.id)} not moved.`,
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={selecting ? nowhere : collisions}
      accessibility={{ announcements }}
      // Slower than the default, which runs past several columns of a phone at once.
      autoScroll={{ acceleration: 3 }}
      onDragStart={(event) => {
        const id = String(event.active.id);
        setActiveId(id);
        sidebar.onStart(tasks.get(id), event);
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        sidebar.onCancel();
        reset();
      }}
    >
      <Stack
        direction="row"
        role="group"
        aria-label={label}
        sx={{
          gap: 2,
          alignItems: "flex-start",
          overflowX: "auto",
          height: { xs: `calc(100dvh - ${194 + covered}px)`, sm: `calc(100dvh - ${214 + covered}px)` },
          pb: 1,
          // Up to the edge of the window, through the padding of the page.
          mr: { xs: -2, sm: -3 },
          pr: { xs: 2, sm: 3 },
          // On phones a swipe stops on a column, except while a card is dragged.
          scrollSnapType: { xs: activeId ? "none" : "x mandatory", sm: "none" },
        }}
      >
        {columns.map((column) => (
          <Column
            key={column.id}
            column={column}
            cards={(order[column.id] ?? []).flatMap((id) => {
              const task = tasks.get(id);
              return task ? [{ id, task }] : [];
            })}
            today={today}
            projects={projects}
            fixed={(task) => (selecting ? !wide || !selection.ids.has(task.id) : fixed(task))}
            ordered={ordered}
            onHide={hidden && (() => hidden.onChange([...hidden.ids, column.id]))}
          />
        ))}
        {(end || away.length > 0) && (
          <Stack sx={{ width: { xs: "82vw", sm: 260 }, flexShrink: 0, scrollSnapAlign: "start", alignItems: "flex-start" }}>
            {end}
            {away.map((column) => (
              <Button
                key={column.id}
                size="small"
                startIcon={<VisibilityOutlinedIcon />}
                onClick={() => hidden?.onChange(hidden.ids.filter((id) => id !== column.id))}
                sx={{ color: "text.secondary", textAlign: "left" }}
              >
                Show {column.title} ({column.cards.length})
              </Button>
            ))}
          </Stack>
        )}
      </Stack>
      <DragOverlay>
        {active && (
          <Paper elevation={6} aria-hidden sx={{ cursor: "grabbing" }}>
            <CardContent task={active} today={today} project={projects?.get(active.project_id)} />
          </Paper>
        )}
      </DragOverlay>
    </DndContext>
  );
}
