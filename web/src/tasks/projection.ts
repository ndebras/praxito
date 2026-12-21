import type { TaskNode } from "./useTasks";

/** Pixels of horizontal drag per level of nesting (the list's indent). */
export const INDENT_PX = 32;

export type Projection = { depth: number; parentId: string | null; index: number };

/** The task and every sub-task below it, in tree order. */
export function withDescendants(items: TaskNode[], id: string): Set<string> {
  const found = new Set([id]);
  for (const item of items) if (item.parent_id && found.has(item.parent_id)) found.add(item.id);
  return found;
}

/**
 * Where a dragged task lands: its depth from the horizontal offset, bounded by its new
 * neighbours, then its parent and its position among its new siblings.
 *
 * `items` is the flat tree without the dragged task's sub-tasks (they move with it).
 */
export function project(items: TaskNode[], activeId: string, overId: string, offsetX: number): Projection | null {
  const from = items.findIndex((i) => i.id === activeId);
  const to = items.findIndex((i) => i.id === overId);
  if (from < 0 || to < 0) return null;
  const moved = [...items];
  const [active] = moved.splice(from, 1);
  moved.splice(to, 0, active);

  const previous = moved[to - 1];
  const next = moved[to + 1];
  const wanted = active.depth + Math.round(offsetX / INDENT_PX);
  const max = previous ? previous.depth + 1 : 0;
  const min = next ? next.depth : 0;
  const depth = Math.max(min, Math.min(max, wanted));

  let parentId: string | null = null;
  if (depth > 0 && previous) {
    if (depth === previous.depth + 1) parentId = previous.id;
    else {
      // The closest task above at the same depth shares the new parent.
      for (let i = to - 1; i >= 0; i -= 1) {
        if (moved[i].depth === depth) {
          parentId = moved[i].parent_id;
          break;
        }
        if (moved[i].depth === depth - 1) {
          parentId = moved[i].id;
          break;
        }
      }
    }
  }
  let index = 0;
  for (let i = 0; i < to; i += 1) {
    if (moved[i].depth === depth && moved[i].parent_id === parentId) index += 1;
  }
  return { depth, parentId, index };
}
