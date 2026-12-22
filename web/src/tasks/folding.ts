import { useSyncExternalStore } from "react";
import type { TaskNode } from "./useTasks";

const STORAGE_KEY = "praxis.folded";
/** Older ids are forgotten: tasks deleted since then would stay for ever. */
const MAX_IDS = 500;

const listeners = new Set<() => void>();
const NONE: ReadonlySet<string> = new Set();
let saved: string | null = null;
let folded = NONE;

/** The folded tasks, read again only when what is saved changed (in another tab too). */
function snapshot(): ReadonlySet<string> {
  let now: string | null;
  try {
    now = localStorage.getItem(STORAGE_KEY);
  } catch {
    return folded; // Private browsing: remembered for the session only.
  }
  if (now !== saved) {
    saved = now;
    try {
      folded = new Set(JSON.parse(now ?? "[]") as string[]);
    } catch {
      folded = NONE;
    }
  }
  return folded;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Folds or unfolds a task, in every list of this browser. */
export function setFolded(id: string, fold: boolean) {
  const next = new Set(snapshot());
  next.delete(id);
  if (fold) next.add(id);
  folded = new Set([...next].slice(-MAX_IDS));
  try {
    saved = JSON.stringify([...folded]);
    localStorage.setItem(STORAGE_KEY, saved);
  } catch {
    // Private browsing.
  }
  listeners.forEach((listener) => listener());
}

/** Ids of the tasks whose sub-tasks are folded (ORG-04), remembered by the browser. */
export const useFolded = () => useSyncExternalStore(subscribe, snapshot);

/** Ids of the tasks shown with sub-tasks under them, in a list in tree order. */
export function parentsOf(rows: TaskNode[]): Set<string> {
  return new Set(rows.filter((row, i) => (rows[i + 1]?.depth ?? 0) > row.depth).map((row) => row.id));
}

/** The rows left once every sub-task of the folded ones is hidden. */
export function unfoldedRows(rows: TaskNode[], ids: ReadonlySet<string>): TaskNode[] {
  let hiddenBelow = Infinity;
  return rows.filter((row) => {
    if (row.depth > hiddenBelow) return false;
    hiddenBelow = ids.has(row.id) ? row.depth : Infinity;
    return true;
  });
}
