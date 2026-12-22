import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";

export type Template = components["schemas"]["TemplateOut"];

export const TEMPLATES = ["templates"];

export function useTemplates(enabled = true) {
  return useQuery({ queryKey: TEMPLATES, queryFn: () => unwrap(api.GET("/api/v1/templates")), enabled });
}

/** Reads an exported template; the server checks its content. */
export async function readTemplate(file: File): Promise<Record<string, unknown>> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    data = null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error(`${file.name} is not a template.`);
  return data as Record<string, unknown>;
}
