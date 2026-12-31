import ChecklistIcon from "@mui/icons-material/Checklist";
import { Button } from "@mui/material";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useLocation } from "react-router";
import type { Task } from "../api/client";
import { isTyping } from "../tasks/keys";

type Selection = {
  /** Rows show a box to select them, instead of the one that completes them. */
  active: boolean;
  ids: ReadonlySet<string>;
  start: () => void;
  stop: () => void;
  toggle: (id: string) => void;
  /** Every task between the last one toggled and this one, as on screen. */
  extend: (id: string) => void;
  selectAll: () => void;
};

const nothing = () => undefined;
const Context = createContext<Selection>({
  active: false,
  ids: new Set(),
  start: nothing,
  stop: nothing,
  toggle: nothing,
  extend: nothing,
  selectAll: nothing,
});

export const useSelection = () => useContext(Context);

/** On the element that shows a task which can be selected; read in screen order. */
export const SELECTABLE = "data-selectable-task";
const shownIds = () => [...document.querySelectorAll(`[${SELECTABLE}]`)].map((e) => e.getAttribute(SELECTABLE) ?? "");

/** The tasks selected for a bulk action (ORG-10); changing page ends the selection. */
export function SelectionProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  const last = useRef<string | null>(null);
  const { pathname } = useLocation();
  const [page, setPage] = useState(pathname);
  if (page !== pathname) {
    setPage(pathname);
    setIds(null);
  }
  const stop = useCallback(() => {
    last.current = null;
    setIds(null);
  }, []);
  const active = ids !== null;

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      // Esc first closes what is open above the page.
      if (event.key !== "Escape" || isTyping(event.target) || document.querySelector('[role="dialog"], .MuiPopover-root')) return;
      stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, stop]);

  const value = useMemo<Selection>(
    () => ({
      active,
      ids: ids ?? new Set(),
      start: () => setIds(new Set()),
      stop,
      toggle: (id) => {
        last.current = id;
        setIds((current) => {
          const next = new Set(current);
          if (!next.delete(id)) next.add(id);
          return next;
        });
      },
      extend: (id) => {
        const shown = shownIds();
        const from = last.current === null ? -1 : shown.indexOf(last.current);
        const to = shown.indexOf(id);
        const range = from < 0 ? [id] : shown.slice(Math.min(from, to), Math.max(from, to) + 1);
        last.current = id;
        setIds((current) => new Set([...(current ?? []), ...range]));
      },
      selectAll: () => setIds(new Set(shownIds())),
    }),
    [active, ids, stop],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** What a click on a task does when it selects it: true if it did. */
export function useSelectOnClick(task: Task) {
  const { active, toggle, extend } = useSelection();
  return (event: MouseEvent): boolean => {
    if (task.is_completed) return active;
    if (event.shiftKey) extend(task.id);
    else if (active || event.ctrlKey || event.metaKey) toggle(task.id);
    else return false;
    return true;
  };
}

/** Longer than the 250 ms that pick a task up by its handle. */
const LONG_PRESS_MS = 500;
/** A finger never stays perfectly still. */
const LONG_PRESS_TOLERANCE = 10;

/** On what can be pressed: a long press does not select its text nor open a menu of the browser. */
export const LONG_PRESSABLE = { "@media (pointer: coarse)": { userSelect: "none", WebkitTouchCallout: "none" } } as const;

/**
 * On a touch screen, a long press on a task starts the selection with it, or extends the
 * selection to it as Shift+click does. Moving the finger, to scroll or swipe, gives up.
 */
export function useLongPress(task: Task, onLongPress?: () => void) {
  const { active, toggle, extend } = useSelection();
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const done = useRef(false);
  const cancel = () => {
    clearTimeout(press.current?.timer);
    press.current = null;
  };
  useEffect(() => cancel, []);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel();
      done.current = false;
      const target = event.target as Element;
      if (task.is_completed || event.pointerType !== "touch" || !event.isPrimary) return;
      // A menu opened from the row is its child for React only; the handle drags the task.
      if (!event.currentTarget.contains(target) || target.closest(".drag-handle")) return;
      const timer = window.setTimeout(() => {
        press.current = null;
        done.current = true;
        if (active) extend(task.id);
        else toggle(task.id);
        navigator.vibrate?.(20);
        onLongPress?.();
      }, LONG_PRESS_MS);
      press.current = { x: event.clientX, y: event.clientY, timer };
    },
    onPointerMove: (event: PointerEvent) => {
      const from = press.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > LONG_PRESS_TOLERANCE) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // The click that ends a long press neither opens the task nor unselects it.
    onClickCapture: (event: MouseEvent) => {
      if (!done.current) return;
      done.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu: (event: MouseEvent) => {
      if (press.current || done.current) event.preventDefault();
    },
  };
}

export function SelectButton() {
  const { active, start, stop } = useSelection();
  return (
    <Button
      size="small"
      startIcon={<ChecklistIcon />}
      aria-pressed={active}
      onClick={active ? stop : start}
      sx={{ flexShrink: 0, color: active ? "primary.main" : "text.secondary", fontWeight: 400 }}
    >
      Select
    </Button>
  );
}
