import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Section } from "../api/client";

export const sectionKeys = {
  all: ["sections"] as const,
  project: (projectId: string) => ["sections", projectId] as const,
};

/** Open sections of a project, in their order. */
export function useSections(projectId: string | undefined) {
  return useQuery({
    queryKey: sectionKeys.project(projectId ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/sections", { params: { query: { project_id: projectId } } })),
    enabled: Boolean(projectId),
  });
}

/** Archived sections of a project, asked for when their dialog opens. */
export function useArchivedSections(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...sectionKeys.project(projectId), "archived"],
    queryFn: async () => {
      const all = await unwrap(api.GET("/api/v1/sections", { params: { query: { project_id: projectId, include_archived: true } } }));
      return all.filter((s) => s.is_archived);
    },
    enabled,
  });
}

type SectionChange =
  | { kind: "create"; projectId: string; name: string }
  | { kind: "rename"; section: Section; name: string }
  | { kind: "describe"; section: Section; description: string }
  | { kind: "move"; section: Section; index: number }
  | { kind: "archive"; section: Section }
  | { kind: "unarchive"; section: Section }
  | { kind: "delete"; section: Section };

/** Every change to a section, then a refresh of the sections and the task lists. */
export function useSectionChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: SectionChange): Promise<unknown> => {
      if (change.kind === "create") {
        return unwrap(api.POST("/api/v1/sections", { body: { project_id: change.projectId, name: change.name } }));
      }
      const path = { params: { path: { section_id: change.section.id } } };
      switch (change.kind) {
        case "rename":
          return unwrap(api.PATCH("/api/v1/sections/{section_id}", { ...path, body: { name: change.name } }));
        case "describe":
          return unwrap(api.PATCH("/api/v1/sections/{section_id}", { ...path, body: { description: change.description } }));
        case "move":
          return unwrap(api.POST("/api/v1/sections/{section_id}/move", { ...path, body: { index: change.index } }));
        case "archive":
          return unwrap(api.POST("/api/v1/sections/{section_id}/archive", path));
        case "unarchive":
          return unwrap(api.POST("/api/v1/sections/{section_id}/unarchive", path));
        case "delete":
          return unwrap(api.DELETE("/api/v1/sections/{section_id}", path));
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: sectionKeys.all });
      void client.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}
