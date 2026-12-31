import CheckIcon from "@mui/icons-material/Check";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import { Box, ListItem, type ListItemProps } from "@mui/material";
import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import type { Task } from "../api/client";
import { LONG_PRESSABLE, useLongPress, useSelection } from "../selection/selection";
import { MoveDialog } from "./MoveDialog";
import { RescheduleDialog } from "./Reschedule";
import { direction, SCREEN_EDGE, SWIPE_DISTANCE, SWIPE_LABELS, swipeStore, type SwipeAction } from "./swipe";
import { useTaskActions } from "./TaskActions";

const LOOK = {
  complete: { icon: <CheckIcon />, color: "success" },
  move: { icon: <DriveFileMoveOutlinedIcon />, color: "info" },
  reschedule: { icon: <EventOutlinedIcon />, color: "warning" },
} as const;

/** What a swipe uncovers: the action, in full color once releasing does it. */
function Uncovered({ action, offset }: { action: Exclude<SwipeAction, "none">; offset: number }) {
  const { icon, color } = LOOK[action];
  const ready = Math.abs(offset) >= SWIPE_DISTANCE;
  return (
    <Box
      aria-hidden
      className="swipe-action"
      sx={{
        position: "absolute",
        top: 0,
        bottom: 0,
        [offset > 0 ? "left" : "right"]: 0,
        width: Math.abs(offset),
        overflow: "hidden",
        whiteSpace: "nowrap",
        display: "flex",
        alignItems: "center",
        gap: 1,
        px: 2,
        flexDirection: offset > 0 ? "row" : "row-reverse",
        bgcolor: ready ? `${color}.main` : "action.hover",
        color: ready ? `${color}.contrastText` : "text.secondary",
        typography: "body2",
        transition: "background-color 0.1s",
      }}
    >
      {icon}
      {action === "move" ? "Move" : SWIPE_LABELS[action]}
    </Box>
  );
}

/**
 * The row of a task in a list. On a touch screen, a swipe to the right or to the left acts on it
 * (VUE-11), and a long press selects it (ORG-10); the round box and the task panel do the same without a gesture.
 */
export function SwipeRow({ task, today, sx, children, ...props }: { task: Task; today: string } & Omit<ListItemProps, "onClick">) {
  const actions = swipeStore.useValue();
  const selecting = useSelection().active;
  const { complete, completingId } = useTaskActions();
  const [offset, setOffset] = useState(0);
  const [asking, setAsking] = useState<"move" | "reschedule" | null>(null);
  const finger = useRef<{ x: number; y: number; swiping: boolean } | null>(null);
  const swipedAt = useRef(-Infinity);
  const enabled = !selecting && !task.is_completed && completingId !== task.id && (actions.right !== "none" || actions.left !== "none");
  const actionFor = (dx: number) => (dx > 0 ? actions.right : actions.left);

  const stop = () => {
    finger.current = null;
    setOffset(0);
  };
  const longPress = useLongPress(task, () => (finger.current = null));
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    longPress.onPointerDown(event);
    finger.current = null;
    const target = event.target as Element;
    if (!enabled || event.pointerType !== "touch" || !event.isPrimary) return;
    // A menu opened from the row is its child for React only; the handle drags the task.
    if (!event.currentTarget.contains(target) || target.closest(".drag-handle")) return;
    if (event.clientX < SCREEN_EDGE || event.clientX > window.innerWidth - SCREEN_EDGE) return;
    finger.current = { x: event.clientX, y: event.clientY, swiping: false };
  };
  const onPointerMove = (event: PointerEvent) => {
    longPress.onPointerMove(event);
    const from = finger.current;
    if (!from || !event.isPrimary) return;
    const dx = event.clientX - from.x;
    if (!from.swiping) {
      const going = direction(dx, event.clientY - from.y);
      if (going === "scroll") finger.current = null;
      if (going !== "swipe") return;
      from.swiping = true;
    }
    setOffset(actionFor(dx) === "none" ? 0 : dx);
  };
  const onPointerUp = (event: PointerEvent) => {
    longPress.onPointerUp();
    const from = finger.current;
    if (!from?.swiping || !event.isPrimary) return;
    const dx = event.clientX - from.x;
    const action = actionFor(dx);
    swipedAt.current = event.timeStamp;
    stop();
    if (Math.abs(dx) < SWIPE_DISTANCE || action === "none") return;
    if (action === "complete") void complete(task);
    else setAsking(action);
  };
  // The click that ends a swipe does not open the task.
  const onClickCapture = (event: MouseEvent) => {
    longPress.onClickCapture(event);
    if (event.timeStamp - swipedAt.current > 300) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const uncovered = offset !== 0 ? actionFor(offset) : "none";
  return (
    <>
      <ListItem
        {...props}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          longPress.onPointerCancel();
          stop();
        }}
        onContextMenu={longPress.onContextMenu}
        onClickCapture={onClickCapture}
        sx={[
          LONG_PRESSABLE,
          // The finger scrolls up and down; sideways is for the swipe.
          enabled && { touchAction: "pan-y pinch-zoom" },
          ...(Array.isArray(sx) ? sx : [sx]),
          // The children stay the same elements: the one under the finger gets its events.
          uncovered !== "none" && { position: "relative", overflow: "hidden", "& > :not(.swipe-action)": { transform: "translateX(var(--swipe))" } },
        ]}
        style={{ "--swipe": `${offset}px` } as CSSProperties}
      >
        {uncovered !== "none" && <Uncovered action={uncovered} offset={offset} />}
        {children}
      </ListItem>
      {asking === "move" && <MoveDialog task={task} onClose={() => setAsking(null)} />}
      {asking === "reschedule" && <RescheduleDialog task={task} today={today} onClose={() => setAsking(null)} />}
    </>
  );
}
