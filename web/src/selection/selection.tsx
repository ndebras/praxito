import ChecklistIcon from "@mui/icons-material/Checklist";
import { Button } from "@mui/material";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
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
