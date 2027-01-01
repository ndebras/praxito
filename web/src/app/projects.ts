import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Project } from "../api/client";
import { copy } from "../offline/copy";
import { OfflineError } from "../offline/network";

export type ViewStyle = "list" | "board" | "table" | "calendar";

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => unwrap(api.GET("/api/v1/projects")),
  });
}

/** Shows a project (or the Inbox) as a list, a board, a table or a calendar, on every device. */
export function useSetViewStyle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ project, viewStyle }: { project: Project; viewStyle: ViewStyle }) =>
      unwrap(api.PATCH("/api/v1/projects/{project_id}", { params: { path: { project_id: project.id } }, body: { view_style: viewStyle } })).catch((error: unknown) => {
        if (!(error instanceof OfflineError)) throw error;
        copy.showAs(project.id, viewStyle);
      }),
    // The view changes at once; the refetch puts it back if the change was refused.
    onMutate: ({ project, viewStyle }) => {
      client.setQueryData<Project[]>(["projects"], (all) => all?.map((p) => (p.id === project.id ? { ...p, view_style: viewStyle } : p)));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
}

/** Puts a project at `index` among those of the same parent, on every device (ORG-02). */
export function useMoveProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ project, index }: { project: Project; index: number }) =>
      unwrap(api.POST("/api/v1/projects/{project_id}/move", { params: { path: { project_id: project.id } }, body: { index } })),
    // The order changes at once; the refetch puts it back if the move was refused.
    onMutate: ({ project, index }) => {
      client.setQueryData<Project[]>(["projects"], (all) => all && movedProject(all, project.id, index));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
}

/** The projects once `id` is at `index` among those of the same parent. */
export function movedProject(projects: Project[], id: string, index: number): Project[] {
  const tree = projectTree(projects);
  const parent = tree.find((p) => p.id === id)?.parent_id;
  const siblings = tree.filter((p) => p.parent_id === parent && p.id !== id).map((p) => p.id);
  siblings.splice(index, 0, id);
  return projects.map((p) => (siblings.includes(p.id) ? { ...p, child_order: siblings.indexOf(p.id) } : p));
}

export type ProjectNode = Project & { depth: number };

/** Projects other than the Inbox, each followed by its sub-projects (manual order). */
export function projectTree(projects: Project[]): ProjectNode[] {
  const children = new Map<string | null, Project[]>();
  for (const project of projects) {
    if (project.is_inbox) continue;
    const siblings = children.get(project.parent_id) ?? [];
    siblings.push(project);
    children.set(project.parent_id, siblings);
  }
  const result: ProjectNode[] = [];
  const visit = (parent: string | null, depth: number) => {
    const siblings = (children.get(parent) ?? []).sort((a, b) => a.child_order - b.child_order);
    for (const project of siblings) {
      result.push({ ...project, depth });
      visit(project.id, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}
