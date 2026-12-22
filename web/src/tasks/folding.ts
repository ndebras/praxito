import { browserStore } from "../app/browserStore";
import type { TaskNode } from "./useTasks";

/** Older ids are forgotten: tasks deleted since then would stay for ever. */
const MAX_IDS = 500;

const store = browserStore<ReadonlySet<string>>("praxis.folded", new Set(), (saved) => new Set(saved as string[]));

/** Folds or unfolds a task, in every list of this browser. */
export function setFolded(id: string, fold: boolean) {
  const next = new Set(store.get());
  next.delete(id);
  if (fold) next.add(id);
  const ids = [...next].slice(-MAX_IDS);
  store.set(new Set(ids), ids);
}

/** Ids of the tasks whose sub-tasks are folded (ORG-04), remembered by the browser. */
export const useFolded = () => store.useValue();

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
