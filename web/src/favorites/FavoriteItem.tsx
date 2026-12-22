import { MenuItem } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";
import { filterKeys } from "../filters/filters";
import { useTaskActions } from "../tasks/TaskActions";

type Kind = "project" | "filter" | "label";

const patch = (kind: Kind, id: string, is_favorite: boolean): Promise<unknown> => {
  const body = { is_favorite };
  if (kind === "project") return unwrap(api.PATCH("/api/v1/projects/{project_id}", { params: { path: { project_id: id } }, body }));
  if (kind === "filter") return unwrap(api.PATCH("/api/v1/filters/{filter_id}", { params: { path: { filter_id: id } }, body }));
  return unwrap(api.PATCH("/api/v1/labels/{label_id}", { params: { path: { label_id: id } }, body }));
};
const KEYS = { project: ["projects"], filter: filterKeys.saved, label: filterKeys.labels };

/** The menu line that puts a project, a filter or a label in the favorites, or takes it out. */
export function FavoriteItem({ kind, item, onClose }: { kind: Kind; item: { id: string; is_favorite: boolean }; onClose: () => void }) {
  const client = useQueryClient();
  const { fail } = useTaskActions();
  const change = useMutation({
    mutationFn: () => patch(kind, item.id, !item.is_favorite),
    onError: (e) => fail(e.message),
    onSettled: () => client.invalidateQueries({ queryKey: KEYS[kind] }),
  });
  return <MenuItem onClick={() => (onClose(), change.mutate())}>{item.is_favorite ? "Remove from favorites" : "Add to favorites"}</MenuItem>;
}
