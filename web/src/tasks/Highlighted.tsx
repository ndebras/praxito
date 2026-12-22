import { Box } from "@mui/material";
import type { QuickAddPreview } from "../api/client";

export type Span = [number, number];

const COLORS: Record<string, string> = {
  date: "success.main",
  time: "success.main",
  recurrence: "success.main",
  deadline: "error.main",
  duration: "info.main",
  reminder: "info.main",
  priority: "warning.main",
  project: "primary.main",
  section: "primary.main",
  label: "secondary.main",
};

/**
 * The sentence with what quick add recognised highlighted (SAI-02). A click on an
 * element un-highlights it, so that it stays in the title; another click restores it.
 */
export function Highlighted({
  text,
  tokens,
  ignored,
  onToggle,
}: {
  text: string;
  tokens: QuickAddPreview["tokens"];
  ignored: Span[];
  onToggle: (span: Span) => void;
}) {
  // The API counts an emoji as one character, JavaScript as two.
  const chars = Array.from(text);
  const slice = (start: number, end?: number) => chars.slice(start, end).join("");
  const marks = [
    ...tokens.map((t) => ({ start: t.start, end: t.end, kind: t.kind, off: false })),
    ...ignored.map(([start, end]) => ({ start, end, kind: "ignored", off: true })),
  ]
    .filter((m) => m.end <= chars.length)
    .sort((a, b) => a.start - b.start);
  const parts = [];
  let last = 0;
  for (const mark of marks) {
    if (mark.start < last) continue;
    if (mark.start > last) parts.push(slice(last, mark.start));
    const piece = slice(mark.start, mark.end);
    parts.push(
      <Box
        component="button"
        type="button"
        key={`${mark.start}-${mark.end}`}
        aria-pressed={!mark.off}
        aria-label={mark.off ? `Recognise “${piece}” again` : `Keep “${piece}” in the title (${mark.kind})`}
        onClick={() => onToggle([mark.start, mark.end])}
        sx={{
          font: "inherit",
          border: 0,
          p: "0 2px",
          borderRadius: 0.5,
          cursor: "pointer",
          color: mark.off ? "text.primary" : COLORS[mark.kind] ?? "primary.main",
          bgcolor: mark.off ? "transparent" : "action.selected",
          textDecoration: mark.off ? "underline dotted" : "none",
        }}
      >
        {piece}
      </Box>,
    );
    last = mark.end;
  }
  if (last < chars.length) parts.push(slice(last));
  return (
    <Box aria-label="Recognised" role="group" sx={{ typography: "body2", mt: 1, overflowWrap: "anywhere", color: "text.secondary" }}>
      {parts}
    </Box>
  );
}
