import { useQuery } from "@tanstack/react-query";
import { api, unwrap, type Project } from "../api/client";

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => unwrap(api.GET("/api/v1/projects")),
  });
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
