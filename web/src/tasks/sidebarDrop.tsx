import type { DragStartEvent } from "@dnd-kit/core";
import { Paper } from "@mui/material";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Project, Task } from "../api/client";
import { useSelection } from "../selection/selection";
import { plainTitle } from "./format";
import { useMoveToProject } from "./useMoveToProject";

/** On the sidebar, on the part of it that scrolls, and on its links to a project (its id). */
export const SIDEBAR = "data-sidebar";
export const SIDEBAR_SCROLL = "data-sidebar-scroll";
export const DROP_PROJECT = "data-drop-project";

/** Near the top or bottom of the sidebar, in pixels, it scrolls. */
const SCROLL_EDGE = 48;
const SCROLL_STEP = 8;

type Drag = {
  task: Task;
  /** What moves: the task, or every selected task when it is one of them. */
  ids: string[];
  x: number;
  y: number;
  /** The pointer is over the sidebar: the task is no longer moved within its list. */
  inside: boolean;
  /** The project under the pointer, when the task can go there. */
  projectId: string | null;
  /** The list does not show the task being dragged: its title follows the pointer everywhere. */
  alwaysShown: boolean;
};

// Lists and boards each have their own drag and drop, and the sidebar is in none of them:
// it is found under the pointer.
let drag: Drag | null = null;
let frame = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const set = (next: Drag | null) => {
  drag = next;
  listeners.forEach((listener) => listener());
};

function follow(x: number, y: number) {
  if (!drag) return;
  const under = document.elementFromPoint(x, y);
  const id = under?.closest(`[${DROP_PROJECT}]`)?.getAttribute(DROP_PROJECT) ?? null;
  // Selected tasks can come from several projects.
  const allowed = drag.ids.length > 1 || (id !== drag.task.project_id && !drag.task.is_completed);
  set({ ...drag, x, y, inside: Boolean(under?.closest(`[${SIDEBAR}]`)), projectId: allowed ? id : null });
}

const onMove = (event: PointerEvent | TouchEvent) => {
  const point = "touches" in event ? event.touches[0] : event;
  if (point) follow(point.clientX, point.clientY);
};

function scroll() {
  frame = requestAnimationFrame(scroll);
  if (!drag?.inside) return;
  const list = document.querySelector(`[${SIDEBAR_SCROLL}]`);
  if (!list) return;
  const { top, bottom } = list.getBoundingClientRect();
  const step = drag.y < top + SCROLL_EDGE ? -SCROLL_STEP : drag.y > bottom - SCROLL_EDGE ? SCROLL_STEP : 0;
  const before = list.scrollTop;
  list.scrollTop += step;
  if (list.scrollTop !== before) follow(drag.x, drag.y);
}

function start(task: Task, ids: string[], alwaysShown: boolean, event: Event) {
  stop();
  // The keyboard moves a task within its list only; the task panel changes its project.
  if (event instanceof KeyboardEvent) return;
  const point = "touches" in event ? (event as TouchEvent).touches[0] : (event as MouseEvent);
  set({ task, ids, x: point?.clientX ?? 0, y: point?.clientY ?? 0, inside: false, projectId: null, alwaysShown });
  // Before dnd-kit's own listeners, which ask where the pointer is.
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("touchmove", onMove, { capture: true, passive: true });
  frame = requestAnimationFrame(scroll);
}

function stop() {
  window.removeEventListener("pointermove", onMove, true);
  window.removeEventListener("touchmove", onMove, true);
  cancelAnimationFrame(frame);
  if (drag) set(null);
}

/** Whether the task being dragged is over the sidebar. */
export const overSidebar = () => drag?.inside ?? false;

/** Whether releasing the task being dragged moves it to this project. */
export const useIsDropTarget = (projectId?: string) =>
  useSyncExternalStore(subscribe, () => projectId !== undefined && drag?.projectId === projectId);

/**
 * Lets the tasks of a list or a board be dropped on a project of the sidebar (ORG-07).
 * `onDrop` returns true when the task was released over the sidebar, on a project or not:
 * its list then leaves it where it was. A selected task takes the whole selection with it.
 */
export function useSidebarDrop({ alwaysShown = false } = {}) {
  const client = useQueryClient();
  const move = useMoveToProject();
  const selection = useSelection();
  const dragging = useRef(false);
  const end = () => {
    dragging.current = false;
    stop();
  };
  // The list can go away during a drag, when its tasks are loaded again.
  useEffect(() => () => void (dragging.current && stop()), []);
  return {
    onStart: (task: Task | undefined, event: DragStartEvent) => {
      if (!task) return;
      dragging.current = true;
      start(task, selection.active ? [...selection.ids] : [task.id], alwaysShown || selection.active, event.activatorEvent);
    },
    onDrop: () => {
      const dropped = drag;
      end();
      if (!dropped?.inside) return false;
      const project = client.getQueryData<Project[]>(["projects"])?.find((p) => p.id === dropped.projectId);
      if (project) move.mutate({ ids: dropped.ids, project, selection: selection.active });
      return true;
    },
    onCancel: end,
  };
}

/** The title of the dragged task, next to the pointer and above the sidebar. */
export function DraggedTask() {
  const shown = useSyncExternalStore(subscribe, () => drag);
  if (!shown || !(shown.inside || shown.alwaysShown)) return null;
  return createPortal(
    <Paper
      elevation={6}
      aria-hidden
      data-testid="dragged-task"
      sx={{ position: "fixed", top: 0, left: 0, zIndex: "tooltip", pointerEvents: "none", px: 1.5, py: 0.75, maxWidth: 240, typography: "body2", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
      style={{ transform: `translate(${shown.x + 12}px, ${shown.y + 12}px)` }}
    >
      {shown.ids.length > 1 ? `${shown.ids.length} tasks` : plainTitle(shown.task.content)}
    </Paper>,
    document.body,
  );
}
