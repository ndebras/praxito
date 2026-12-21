/** Ids of the cards of each column, top to bottom. */
export type BoardOrder = Record<string, string[]>;

export function columnOf(order: BoardOrder, cardId: string): string | undefined {
  return Object.keys(order).find((column) => order[column].includes(cardId));
}

/**
 * `order` with the card moved over another card, or over a column (its end).
 * Returns the same object when nothing changes.
 */
export function moveCard(order: BoardOrder, cardId: string, over: { column: string; card?: string }): BoardOrder {
  const from = columnOf(order, cardId);
  if (from === undefined || !(over.column in order) || over.card === cardId) return order;
  const rest = order[from].filter((id) => id !== cardId);
  const target = from === over.column ? rest : order[over.column];
  // Within a column the card takes the place of the one it is over, whichever way it goes.
  const place = over.card === undefined ? target.length : order[over.column].indexOf(over.card);
  const moved = [...target.slice(0, place), cardId, ...target.slice(place)];
  if (from === over.column && moved.every((id, i) => id === order[from][i])) return order;
  return { ...order, [from]: rest, [over.column]: moved };
}

/**
 * Index among all the siblings (without the card) of a card dropped in a column that may
 * show only some of them: right after the nearest sibling shown above it, else right
 * before the nearest one below it.
 */
export function siblingIndex(siblings: string[], column: string[], cardId: string): number {
  const others = siblings.filter((id) => id !== cardId);
  const place = column.indexOf(cardId);
  const above = column.slice(0, place).reverse().find((id) => others.includes(id));
  if (above !== undefined) return others.indexOf(above) + 1;
  const below = column.slice(place + 1).find((id) => others.includes(id));
  return below === undefined ? others.length : others.indexOf(below);
}
