import { Dialog, DialogTitle, ListItemText, MenuItem, MenuList } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Task } from "../api/client";
import type { components } from "../api/schema";
import { projectTree, useProjects } from "../app/projects";
import { plainTitle } from "./format";
import { useTaskActions } from "./TaskActions";
import { taskKeys } from "./useTasks";

const send = (operations: components["schemas"]["TaskOperation"][]) => unwrap(api.POST("/api/v1/tasks/batch", { body: { operations } }));

/** Moves a task and its sub-tasks to the project chosen, with Undo. */
export function MoveDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const client = useQueryClient();
  const { offerUndo, fail } = useTaskActions();
  const projects = useProjects().data ?? [];
  const inbox = projects.find((p) => p.is_inbox);
  const move = useMutation({
    mutationFn: ({ id }: { id: string; name: string }) => send([{ task_id: task.id, action: "update", changes: { project_id: id } }]),
    onSuccess: ({ undo }, { name }) => offerUndo(`Task moved to ${name}`, () => send(undo)),
    onError: (e) => fail(e.message),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: taskKeys.all });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="move-title">
      <DialogTitle id="move-title">Move “{plainTitle(task.content)}” to</DialogTitle>
      <MenuList sx={{ overflowY: "auto" }}>
        {[...(inbox ? [{ ...inbox, name: "Inbox", depth: 0 }] : []), ...projectTree(projects)].map(({ id, name, depth }) => (
          <MenuItem key={id} disabled={id === task.project_id || move.isPending} sx={{ pl: 3 + depth * 2 }} onClick={() => move.mutate({ id, name })}>
            <ListItemText primary={name} />
          </MenuItem>
        ))}
      </MenuList>
    </Dialog>
  );
}
