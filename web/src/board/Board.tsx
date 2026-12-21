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
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import { Box, List, Paper, Stack, Typography } from "@mui/material";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import type { Task } from "../api/client";
import { ROW_ACTIONS, TaskRowContent } from "../tasks/TaskList";
import { boardKeyboardCoordinates, COLUMN } from "./keyboard";
import { columnOf, moveCard, type BoardOrder } from "./order";

export type BoardColumn = {
  id: string;
  title: string;
  /** Replaces the plain title. */
  header?: ReactNode;
  footer?: ReactNode;
  cards: Task[];
};

/** A card dropped in a new place; `column` lists the cards of the `to` column, it included. */
export type Drop = { task: Task; from: string; to: string; column: string[] };

const isColumn = (id: UniqueIdentifier) => String(id).startsWith(COLUMN);

/** Under the pointer, the card rather than its column; else (keyboard, gaps) the closest. */
const collisions: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  if (under.length === 0) return closestCorners(args).slice(0, 1);
  return [under.find((hit) => !isColumn(hit.id)) ?? under[0]];
};

function CardContent({ task, today, handle }: { task: Task; today: string; handle?: ReactNode }) {
  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", pl: 1.5, pr: 0.5, py: 0.5 }}>
      <TaskRowContent task={task} today={today} />
      {handle}
    </Box>
  );
}

function Card({ task, today, fixed }: { task: Task; today: string; fixed: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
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
        handle={
          !fixed && (
            // For the keyboard: Space picks the card up, the arrows move it.
            <Box
              ref={setActivatorNodeRef}
              className="drag-handle"
              {...attributes}
              aria-label={`Move ${task.content}`}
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

function Column({ column, cards, today, fixed }: { column: BoardColumn; cards: Task[]; today: string; fixed: (task: Task) => boolean }) {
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
        bgcolor: isOver ? "action.selected" : "action.hover",
        p: 1,
      }}
    >
      {column.header ?? (
        <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, px: 0.5, py: 0.25 }}>
          {column.title}
        </Typography>
      )}
      <SortableContext items={cards.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <List
          aria-label={`${column.title} tasks`}
          disablePadding
          sx={{ display: "flex", flexDirection: "column", gap: 1, overflowY: "auto", minHeight: 48, flexShrink: 1, py: 1 }}
        >
          {cards.map((task) => (
            <Card key={task.id} task={task} today={today} fixed={fixed(task)} />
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
 * the `columns` it is given again.
 */
export function Board({
  label,
  columns,
  today,
  fixed = () => false,
  onDrop,
  end,
}: {
  label: string;
  columns: BoardColumn[];
  today: string;
  /** Cards that cannot be dragged. */
  fixed?: (task: Task) => boolean;
  onDrop: (drop: Drop) => Promise<unknown>;
  /** After the last column. */
  end?: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [moved, setMoved] = useState<BoardOrder | null>(null);

  const saved: BoardOrder = Object.fromEntries(columns.map((c) => [c.id, c.cards.map((t) => t.id)]));
  const order = moved ?? saved;
  const tasks = new Map(columns.flatMap((c) => c.cards.map((t) => [t.id, t] as const)));
  const active = activeId ? tasks.get(activeId) : undefined;

  const target = (id: UniqueIdentifier) => {
    if (isColumn(id)) return { column: String(id).slice(COLUMN.length) };
    const column = columnOf(order, String(id));
    return column === undefined ? null : { column, card: String(id) };
  };
  const reset = () => {
    setActiveId(null);
    setMoved(null);
  };
  // Between columns the card moves while it is dragged, to show where it would land.
  const onDragOver = ({ active: card, over }: DragOverEvent) => {
    const to = over && target(over.id);
    if (to && to.column !== columnOf(order, String(card.id))) setMoved(moveCard(order, String(card.id), to));
  };
  const onDragEnd = ({ active: card, over }: DragEndEvent) => {
    const id = String(card.id);
    const task = tasks.get(id);
    const from = columnOf(saved, id);
    const to = over && target(over.id);
    const final = to ? moveCard(order, id, to) : order;
    const column = columnOf(final, id);
    if (!task || !to || from === undefined || column === undefined || (from === column && final[column].join() === saved[column].join())) {
      return reset();
    }
    setActiveId(null);
    setMoved(final);
    void onDrop({ task, from, to: column, column: final[column] }).finally(() => setMoved(null));
  };

  const name = (id: UniqueIdentifier) => tasks.get(String(id))?.content ?? "";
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
      collisionDetection={collisions}
      accessibility={{ announcements }}
      // Slower than the default, which runs past several columns of a phone at once.
      autoScroll={{ acceleration: 3 }}
      onDragStart={({ active: card }) => setActiveId(String(card.id))}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={reset}
    >
      <Stack
        direction="row"
        role="group"
        aria-label={label}
        sx={{
          gap: 2,
          alignItems: "flex-start",
          overflowX: "auto",
          height: { xs: "calc(100dvh - 150px)", sm: "calc(100dvh - 170px)" },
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
            cards={(order[column.id] ?? []).flatMap((id) => tasks.get(id) ?? [])}
            today={today}
            fixed={fixed}
          />
        ))}
        {end}
      </Stack>
      <DragOverlay>
        {active && (
          <Paper elevation={6} aria-hidden sx={{ cursor: "grabbing" }}>
            <CardContent task={active} today={today} />
          </Paper>
        )}
      </DragOverlay>
    </DndContext>
  );
}
