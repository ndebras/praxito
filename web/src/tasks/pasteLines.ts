/** One line of a multi-line paste: its sentence and its indent (SAI-04). */
export type PastedLine = { text: string; indent: number };

const BULLET = /^(?:[-*+•]\s+|\d+[.)]\s+)?(?:\[[ xX]?\]\s+)?/;

/**
 * Splits pasted text into task lines. Tabs count as four spaces; list bullets
 * ("- ", "* ", "1. ") and checkboxes ("[ ] ") are dropped; blank lines are skipped.
 */
export function pasteLines(text: string): PastedLine[] {
  return text
    .split(/\r?\n/)
    .map((raw) => {
      const expanded = raw.replace(/\t/g, "    ");
      const indent = expanded.length - expanded.trimStart().length;
      return { text: expanded.trim().replace(BULLET, "").trim(), indent };
    })
    .filter((line) => line.text !== "");
}
