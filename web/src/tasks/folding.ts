import { browserStore } from "../app/browserStore";
import type { TaskNode } from "./useTasks";

/** Older ids are forgotten: tasks deleted since then would stay for ever. */
const MAX_IDS = 500;

/** Ids of what is folded, remembered by the browser. */
function foldedIds(key: string) {
  const store = browserStore<ReadonlySet<string>>(key, new Set(), (saved) => new Set(saved as string[]));
  const setFolded = (id: string, fold: boolean) => {
    const next = new Set(store.get());
    next.delete(id);
    if (fold) next.add(id);
    const ids = [...next].slice(-MAX_IDS);
    store.set(new Set(ids), ids);
  };
  return { setFolded, useFolded: store.useValue };
}

/** Tasks whose sub-tasks are folded (ORG-04), in every list of this browser. */
export const { setFolded, useFolded } = foldedIds("praxis.folded");

/** Projects whose sub-projects are folded in the sidebar (ORG-02). */
export const { setFolded: setProjectFolded, useFolded: useFoldedProjects } = foldedIds("praxis.foldedProjects");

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
