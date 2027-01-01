import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, ApiError, server, unwrap } from "../api/client";
import { isoToday } from "../tasks/format";
import { copy } from "./copy";
import type { Kind } from "./db";
import { isOffline, onNetworkChange, setOffline } from "./network";
import { queue } from "./queue";
import { sendChanges } from "./sendChanges";

/** How often the changes made elsewhere (by Claude, on another device) are asked for. */
const EVERY_MS = 30_000;
/** Offline, how often the server is tried. */
const RETRY_MS = 5000;
/** Once a day, everything is read again: a copy that went wrong does not stay so. */
const FULL_MS = 24 * 3600_000;
/** After an action, its other effects are left time to settle. */
const AFTER_MS = 1000;
/** A filter changes with the tasks and with the clock: its kept result is renewed this often. */
const FILTER_MS = 10 * 60_000;

/** The queries that show each kind of object. */
const SHOWN: Record<Kind, string[]> = {
  project: ["projects", "tasks"],
  section: ["sections", "tasks"],
  label: ["labels", "tasks"],
  filter: ["filters"],
  task: ["tasks"],
  comment: ["comments", "tasks"],
};

/** Sends the changes made offline, brings the copy up to date, then refreshes what is on screen if something changed. */
export async function pull(client: QueryClient, userId: string): Promise<void> {
  const { erased } = copy;
  const first = copy.meta === null;
  const wasOffline = isOffline();
  const sent = await sendChanges();
  const since = copy.meta && Date.now() - copy.meta.fullAt < FULL_MS ? copy.meta.cursor : undefined;
  const found = await unwrap(server.GET("/api/v1/sync", { params: { query: { since, completed: false } } }));
  if (erased !== copy.erased) return; // signed out meanwhile
  const changed = await copy.apply(found, userId);
  if (wasOffline || sent) await client.invalidateQueries();
  else if (!first) {
    const keys = new Set([...changed].flatMap((kind) => SHOWN[kind]));
    await Promise.all([...keys].map((key) => client.invalidateQueries({ queryKey: [key] })));
  }
  await keepFilterResults();
}

/** Runs the saved filters whose kept result is old: the device cannot run them by itself. */
async function keepFilterResults(): Promise<void> {
  const { erased } = copy;
  for (const { query } of [...copy.data.filter.values()]) {
    if (Date.now() - (copy.results.get(query)?.at ?? 0) < FILTER_MS) continue;
    try {
      const groups = await unwrap(api.GET("/api/v1/views/filter", { params: { query: { query } } }));
      if (isOffline() || erased !== copy.erased) return;
      await copy.keepResult(query, groups);
    } catch (error) {
      if (!(error instanceof ApiError)) return;
      await copy.keepResult(query, []); // a filter that no longer runs: not tried again at once
    }
  }
}

/**
 * Keeps the copy and the screen up to date without reloading (API-03): at launch, when the app
 * comes back to the front, after each action and every 30 seconds while it is visible. Offline, it
 * tries the server until it answers.
 */
export function useLiveUpdates(userId: string, timezone: string): void {
  const client = useQueryClient();
  useEffect(() => {
    let stopped = false;
    let running: Promise<void> | null = null;
    let again = false; // asked for while it was running
    let timer: ReturnType<typeof setTimeout> | undefined;
    let day = isoToday(timezone);
    const plan = (delay: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(run, delay);
    };
    const run = () => {
      if (document.visibilityState === "hidden") return; // planned again once visible
      // After midnight, the views are those of the new day.
      if (day !== (day = isoToday(timezone))) void client.invalidateQueries({ queryKey: ["tasks"] });
      if (running) return void (again = true);
      running = pull(client, userId)
        .catch((error: unknown) => {
          // The session ended: the app asks to sign in, and the changes to send wait for it.
          // Otherwise the next one catches up.
          if (!(error instanceof ApiError) || (error.status !== 401 && error.status !== 403)) return;
          setOffline(false);
          void client.invalidateQueries({ queryKey: ["me"] });
        })
        .finally(() => {
          running = null;
          plan(again ? 0 : isOffline() || queue.items.length > 0 ? RETRY_MS : EVERY_MS);
          again = false;
        });
    };
    const shown = () => document.visibilityState === "visible" && run();
    const unsubscribe = client.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") plan(AFTER_MS);
    });
    // Just lost: what is on screen is asked again, from the device, and the server is tried soon.
    const unwatch = onNetworkChange(() => {
      if (!isOffline()) return;
      void client.invalidateQueries();
      plan(RETRY_MS);
    });
    // What is done in another tab shows here too; what it sent comes with the next pull.
    const unqueue = queue.onChange((word, elsewhere) => {
      if (word === "news") return;
      // Such as a sentence corrected in Waiting: sent soon, without any other action.
      if (!elsewhere) return void (word !== "sent" && queue.items.length > 0 && plan(AFTER_MS));
      if (word === "sent") return run();
      copy.rebuild();
      void client.invalidateQueries({ queryKey: ["tasks"] });
      void client.invalidateQueries({ queryKey: ["comments"] });
      plan(AFTER_MS);
    });
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("online", run);
    void copy.load().then(() => !stopped && run());
    // So that the browser does not erase the copy, nor the changes to send, when it lacks room.
    void navigator.storage?.persist?.().catch(() => undefined);
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      unwatch();
      unqueue();
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("online", run);
    };
  }, [client, userId, timezone]);
}
