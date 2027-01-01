import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, unwrap } from "../api/client";
import { copy } from "./copy";
import type { Kind } from "./db";

/** How often the changes made elsewhere (by Claude, on another device) are asked for. */
export const EVERY_MS = 30_000;
/** Once a day, everything is read again: a copy that went wrong does not stay so. */
const FULL_MS = 24 * 3600_000;
/** After an action, its other effects are left time to settle. */
const AFTER_MS = 1000;

/** The queries that show each kind of object. */
const SHOWN: Record<Kind, string[]> = {
  project: ["projects", "tasks"],
  section: ["sections", "tasks"],
  label: ["labels", "tasks"],
  filter: ["filters"],
  task: ["tasks"],
  comment: ["comments", "tasks"],
};

/** Brings the copy up to date, then refreshes what is on screen if something changed. */
export async function pull(client: QueryClient, userId: string): Promise<void> {
  const { erased } = copy;
  const first = copy.meta === null;
  const since = copy.meta && Date.now() - copy.meta.fullAt < FULL_MS ? copy.meta.cursor : undefined;
  const found = await unwrap(api.GET("/api/v1/sync", { params: { query: { since, completed: false } } }));
  if (erased !== copy.erased) return; // signed out meanwhile
  const changed = await copy.apply(found, userId);
  if (first) return; // the screen was just loaded
  const keys = new Set([...changed].flatMap((kind) => SHOWN[kind]));
  await Promise.all([...keys].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

/**
 * Keeps the copy and the screen up to date without reloading (API-03): at launch, when the app
 * comes back to the front, after each action and every 30 seconds while it is visible.
 */
export function useLiveUpdates(userId: string): void {
  const client = useQueryClient();
  useEffect(() => {
    let stopped = false;
    let running: Promise<void> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = (delay: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(run, delay);
    };
    const run = () => {
      if (document.visibilityState === "hidden") return; // planned again once visible
      running ??= pull(client, userId)
        .catch(() => undefined) // the next one catches up
        .finally(() => {
          running = null;
          plan(EVERY_MS);
        });
    };
    const shown = () => document.visibilityState === "visible" && run();
    const unsubscribe = client.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") plan(AFTER_MS);
    });
    document.addEventListener("visibilitychange", shown);
    void copy.load(userId).catch(() => undefined).then(() => !stopped && run());
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", shown);
    };
  }, [client, userId]);
}
