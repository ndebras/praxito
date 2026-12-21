import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import CloseIcon from "@mui/icons-material/Close";
import { Badge, Drawer, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import { useState } from "react";
import type { Project } from "../api/client";
import { Comments, useComments } from "./Comments";

/** Button of a project page that opens the comments of the project in a side panel. */
export function ProjectComments({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const count = useComments({ projectId: project.id }).data?.length ?? 0;
  const label = `Project comments (${count})`;
  return (
    <>
      <Tooltip title={label}>
        <IconButton aria-label={label} onClick={() => setOpen(true)}>
          <Badge badgeContent={count} color="primary">
            <ChatBubbleOutlineIcon />
          </Badge>
        </IconButton>
      </Tooltip>
      <Drawer
        anchor="right"
        open={open}
        onClose={() => setOpen(false)}
        sx={{ zIndex: (t) => t.zIndex.modal }}
        slotProps={{ paper: { sx: { width: { xs: "100%", sm: 420 }, p: 2 }, role: "dialog", "aria-label": `Comments of ${project.name}` } as object }}
      >
        <Stack direction="row" sx={{ alignItems: "center", mb: 2 }}>
          <Typography variant="h6" component="h2" noWrap sx={{ flexGrow: 1 }}>
            {project.name}
          </Typography>
          <IconButton aria-label="Close" onClick={() => setOpen(false)}>
            <CloseIcon />
          </IconButton>
        </Stack>
        <Comments on={{ projectId: project.id }} />
      </Drawer>
    </>
  );
}
