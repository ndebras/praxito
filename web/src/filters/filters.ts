import { useQuery } from "@tanstack/react-query";
import { api, ApiError, unwrap } from "../api/client";
import type { components } from "../api/schema";

export type SavedFilter = components["schemas"]["FilterOut"];
export type FilterGroup = components["schemas"]["FilterGroup"];
export type Label = components["schemas"]["LabelOut"];

export const filterKeys = {
  saved: ["filters"] as const,
  // Under "tasks" so that every task change refreshes the results.
  run: (query: string) => ["tasks", "filter", query] as const,
  search: (words: string) => ["tasks", "search", words] as const,
};

export function useSavedFilters() {
  return useQuery({ queryKey: filterKeys.saved, queryFn: () => unwrap(api.GET("/api/v1/filters")) });
}

export function useLabels() {
  return useQuery({ queryKey: ["labels"], queryFn: () => unwrap(api.GET("/api/v1/labels")) });
}

export const runFilter = (query: string) => unwrap(api.GET("/api/v1/views/filter", { params: { query: { query } } }));

export const searchTasks = (q: string) => unwrap(api.GET("/api/v1/search", { params: { query: { q } } }));

/** Where a refused query is wrong, from the API's 422 answer (FIL-03). */
export type QueryProblem = { message: string; position: number; length: number };

export function queryProblem(error: unknown): QueryProblem | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const body = (error.body as { error?: { field?: string; position?: number; length?: number } } | null)?.error;
  if (body?.field !== "query" || typeof body.position !== "number") return null;
  return { message: error.message, position: body.position, length: body.length ?? 1 };
}
