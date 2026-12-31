import { Dialog, DialogTitle, ListItemText, MenuItem, MenuList } from "@mui/material";
import type { Task } from "../api/client";
import { projectTree, useProjects } from "../app/projects";
import { plainTitle } from "./format";
import { useMoveToProject } from "./useMoveToProject";

/** Moves a task and its sub-tasks to the project chosen, with Undo. */
export function MoveDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const projects = useProjects().data ?? [];
  const inbox = projects.find((p) => p.is_inbox);
  const move = useMoveToProject();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="move-title">
      <DialogTitle id="move-title">Move “{plainTitle(task.content)}” to</DialogTitle>
      <MenuList sx={{ overflowY: "auto" }}>
        {[...(inbox ? [{ ...inbox, name: "Inbox", depth: 0 }] : []), ...projectTree(projects)].map((project) => (
          <MenuItem
            key={project.id}
            disabled={project.id === task.project_id || move.isPending}
            sx={{ pl: 3 + project.depth * 2 }}
            onClick={() => move.mutate({ ids: [task.id], project }, { onSettled: onClose })}
          >
            <ListItemText primary={project.name} />
          </MenuItem>
        ))}
      </MenuList>
    </Dialog>
  );
}
