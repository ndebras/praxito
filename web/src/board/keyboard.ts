import { KeyboardCode, type KeyboardCoordinateGetter } from "@dnd-kit/core";

/** Prefix of the droppable id of a column; cards use their task id. */
export const COLUMN = "column:";

/**
 * Arrow keys while a card is held: left and right go to the top of the next column, up
 * and down to the next card of the same column. dnd-kit's own getter picks the closest
 * droppable in that direction, often the column the card is already in.
 */
export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect: card, droppableRects, droppableContainers, active } = context;
  const step = { [KeyboardCode.Left]: -1, [KeyboardCode.Up]: -1, [KeyboardCode.Right]: 1, [KeyboardCode.Down]: 1 }[event.code];
  if (!step || !card) return undefined;
  event.preventDefault();
  const rects = droppableContainers.getEnabled().flatMap(({ id }) => {
    const rect = droppableRects.get(id);
    return rect ? [{ id: String(id), rect }] : [];
  });
  const columns = rects.filter(({ id }) => id.startsWith(COLUMN)).sort((a, b) => a.rect.left - b.rect.left);
  const middle = card.left + card.width / 2;
  const here = columns.findIndex(({ rect }) => middle >= rect.left && middle <= rect.right);

  if (event.code === KeyboardCode.Left || event.code === KeyboardCode.Right) {
    const next = columns[here + step]?.rect;
    if (here < 0 || !next) return undefined;
    const first = rects.filter(({ id, rect }) => !id.startsWith(COLUMN) && rect.left >= next.left && rect.right <= next.right);
    return { x: next.left + (next.width - card.width) / 2, y: Math.min(...first.map(({ rect }) => rect.top), next.bottom - card.height) };
  }
  const column = columns[here]?.rect;
  const cards = rects
    .filter(({ id, rect }) => !id.startsWith(COLUMN) && id !== String(active?.id) && column && rect.left >= column.left && rect.right <= column.right)
    .filter(({ rect }) => (rect.top - card.top) * step > 1)
    .sort((a, b) => (a.rect.top - b.rect.top) * step);
  return cards[0] && { x: cards[0].rect.left, y: cards[0].rect.top };
};
