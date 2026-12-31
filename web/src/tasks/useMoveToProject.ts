import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Project } from "../api/client";
import { useSelection } from "../selection/selection";
import type { components } from "../api/schema";
import { useTaskActions } from "./TaskActions";
import { taskKeys } from "./useTasks";

const send = (operations: components["schemas"]["TaskOperation"][]) => unwrap(api.POST("/api/v1/tasks/batch", { body: { operations } }));

/** Moves tasks and their sub-tasks to another project, with Undo. Moving several ends the selection. */
export function useMoveToProject() {
  const client = useQueryClient();
  const { offerUndo, fail } = useTaskActions();
  const { stop } = useSelection();
  return useMutation({
    mutationFn: ({ ids, project }: { ids: string[]; project: Project; selection?: boolean }) =>
      send(ids.map((id) => ({ task_id: id, action: "update", changes: { project_id: project.id } }))),
    onSuccess: ({ undo }, { ids, project, selection }) => {
      const what = ids.length === 1 ? "Task" : `${ids.length} tasks`;
      // Nothing to undo: they were all there already.
      if (undo.length > 0) offerUndo(`${what} moved to ${project.is_inbox ? "Inbox" : project.name}`, () => send(undo));
      if (selection) stop();
    },
    onError: (e) => fail(`Not moved: ${e.message}`),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}
