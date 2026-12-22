import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Box, IconButton } from "@mui/material";
import type { Task } from "../api/client";
import { setFolded } from "./folding";
import { plainTitle } from "./format";

const SIZE = 28;

/** Folds or unfolds the sub-tasks of a row; an empty space keeps the other rows aligned. */
export function FoldButton({ task, parent, folded }: { task: Task; parent: boolean; folded: boolean }) {
  if (!parent) return <Box sx={{ width: SIZE, flexShrink: 0 }} />;
  return (
    <IconButton
      size="small"
      aria-label={`Sub-tasks of ${plainTitle(task.content)}`}
      aria-expanded={!folded}
      onClick={() => setFolded(task.id, !folded)}
      sx={{ width: SIZE, height: SIZE, p: 0, mt: 0.5, flexShrink: 0 }}
    >
      <ChevronRightIcon fontSize="small" sx={{ transform: folded ? "none" : "rotate(90deg)", transition: "transform 0.15s" }} />
    </IconButton>
  );
}
