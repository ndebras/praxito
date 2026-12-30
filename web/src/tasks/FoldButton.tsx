import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Box, IconButton } from "@mui/material";
import type { Task } from "../api/client";
import { setFolded } from "./folding";
import { plainTitle } from "./format";

const SIZE = 28;

/** The arrow that folds what `label` names. */
export function FoldArrow({ label, folded, onFold, sx }: { label: string; folded: boolean; onFold: (fold: boolean) => void; sx?: { mt: number } }) {
  return (
    <IconButton size="small" aria-label={label} aria-expanded={!folded} onClick={() => onFold(!folded)} sx={{ width: SIZE, height: SIZE, p: 0, flexShrink: 0, ...sx }}>
      <ChevronRightIcon fontSize="small" sx={{ transform: folded ? "none" : "rotate(90deg)", transition: "transform 0.15s" }} />
    </IconButton>
  );
}

/** Folds or unfolds the sub-tasks of a row; an empty space keeps the other rows aligned. */
export function FoldButton({ task, parent, folded }: { task: Task; parent: boolean; folded: boolean }) {
  if (!parent) return <Box sx={{ width: SIZE, flexShrink: 0 }} />;
  return <FoldArrow label={`Sub-tasks of ${plainTitle(task.content)}`} folded={folded} onFold={(fold) => setFolded(task.id, fold)} sx={{ mt: 0.5 }} />;
}
