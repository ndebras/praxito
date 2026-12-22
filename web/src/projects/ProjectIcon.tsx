import CircleIcon from "@mui/icons-material/Circle";
import { Box } from "@mui/material";
import type { Project } from "../api/client";
import { projectColor } from "./colors";
import { lastEmoji } from "./emoji";

/** The emoji of a project, or else a dot of its color. */
export function ProjectIcon({ project }: { project: Project }) {
  const emoji = lastEmoji(project.icon ?? "");
  if (!emoji) return <CircleIcon fontSize="small" sx={{ color: projectColor(project.color) }} />;
  return (
    <Box component="span" aria-hidden sx={{ width: 20, fontSize: 18, lineHeight: "20px", textAlign: "center", color: "text.primary" }}>
      {emoji}
    </Box>
  );
}
