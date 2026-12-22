import { Alert, Box, Button, Chip, CircularProgress, List, ListItem, ListItemText, Tab, Tabs, Typography } from "@mui/material";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { api, unwrap, type Task } from "../api/client";
import type { components } from "../api/schema";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { dayLabel, isoToday } from "../tasks/format";
import { TaskList } from "../tasks/TaskList";

type Event = components["schemas"]["ActivityOut"];
type McpCall = components["schemas"]["McpCallOut"];

const PAGE = 100;
const COMPLETED_DAYS = 30;

/** Day (YYYY-MM-DD) and time (HH:MM) of an instant in a time zone. */
export function localMoment(iso: string, timeZone: string): { day: string; time: string } {
  const date = new Date(iso);
  // A year under 1000 comes without its zeros ("202-12-24"), which no date function reads.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(date).padStart(10, "0");
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  return { day, time };
}

const VERBS: Record<string, string> = {
  created: "Created",
  updated: "Changed",
  deleted: "Deleted",
  completed: "Completed",
  reopened: "Reopened",
  restored: "Restored",
  moved: "Moved",
  archived: "Archived",
  unarchived: "Unarchived",
};

/** "Changed task “Buy milk”: priority, due_date". */
export function describe(event: Event): string {
  const verb = VERBS[event.action] ?? event.action[0].toUpperCase() + event.action.slice(1);
  const name = event.title ? ` “${event.title}”` : "";
  const fields = event.action === "updated" && event.after ? Object.keys(event.after).join(", ") : "";
  return `${verb} ${event.object_type}${name}${fields ? `: ${fields.replaceAll("_", " ")}` : ""}`;
}

function origin(event: { origin?: string; client: string | null }): string {
  const where = event.origin === "mcp" ? "MCP" : event.origin === "api" ? "API" : event.origin === "cli" ? "CLI" : event.origin ?? "";
  return event.client ? `${where} · ${event.client}`.replace(/^ · /, "") : where;
}

/** Items grouped under a heading per day, latest day first. */
function ByDay<T>({ items, day, render, today, label }: { items: T[]; day: (item: T) => string; render: (item: T) => ReactNode; today: string; label: string }) {
  const groups: [string, T[]][] = [];
  for (const item of items) {
    const key = day(item);
    if (groups.at(-1)?.[0] !== key) groups.push([key, []]);
    groups.at(-1)![1].push(item);
  }
  return (
    <>
      {groups.map(([key, group]) => (
        <section key={key} aria-label={dayLabel(key, today)}>
          <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mt: 3, mb: 0.5 }}>
            {dayLabel(key, today)}
          </Typography>
          <List dense disablePadding aria-label={`${label}, ${dayLabel(key, today)}`}>
            {group.map(render)}
          </List>
        </section>
      ))}
    </>
  );
}

function Pending({ label }: { label: string }) {
  return (
    <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
      <CircularProgress aria-label={label} />
    </Box>
  );
}

function Changes({ timezone, today }: { timezone: string; today: string }) {
  const pages = useInfiniteQuery({
    queryKey: ["tasks", "activity"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(api.GET("/api/v1/activity", { params: { query: { limit: PAGE, before_id: pageParam } } })),
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)?.id : undefined),
  });
  if (pages.isPending) return <Pending label="Loading the activity" />;
  if (pages.isError) return <Alert severity="error">Could not load the activity: {pages.error.message}</Alert>;
  const events = pages.data.pages.flat();
  if (events.length === 0) return <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>No change yet.</Typography>;
  return (
    <>
      <ByDay
        items={events}
        today={today}
        label="Changes"
        day={(e) => localMoment(e.occurred_at, timezone).day}
        render={(e) => (
          <ListItem key={e.id} disableGutters secondaryAction={<Chip size="small" variant="outlined" label={origin(e)} />}>
            <ListItemText primary={describe(e)} secondary={localMoment(e.occurred_at, timezone).time} sx={{ pr: 16 }} />
          </ListItem>
        )}
      />
      {pages.hasNextPage && (
        <Button onClick={() => pages.fetchNextPage()} disabled={pages.isFetchingNextPage} sx={{ mt: 2 }}>
          Show older changes
        </Button>
      )}
    </>
  );
}

function Completed({ timezone, today }: { timezone: string; today: string }) {
  const projects = new Map((useProjects().data ?? []).map((p) => [p.id, p]));
  const found = useQuery({
    queryKey: ["tasks", "completed", COMPLETED_DAYS],
    queryFn: () => unwrap(api.GET("/api/v1/views/completed", { params: { query: { days: COMPLETED_DAYS } } })),
  });
  if (found.isPending) return <Pending label="Loading completed tasks" />;
  if (found.isError) return <Alert severity="error">Could not load completed tasks: {found.error.message}</Alert>;
  if (found.data.length === 0) {
    return <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>Nothing completed in the last {COMPLETED_DAYS} days.</Typography>;
  }
  const byDay = new Map<string, Task[]>();
  for (const task of found.data) {
    const day = localMoment(task.completed_at ?? task.updated_at, timezone).day;
    byDay.set(day, [...(byDay.get(day) ?? []), task]);
  }
  return (
    <>
      {[...byDay].map(([day, tasks]) => (
        <section key={day} aria-label={dayLabel(day, today)}>
          <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mt: 3, mb: 0.5 }}>
            {dayLabel(day, today)} · {tasks.length}
          </Typography>
          <TaskList label={`Completed ${dayLabel(day, today)}`} tasks={tasks} today={today} projects={projects} />
        </section>
      ))}
    </>
  );
}

function McpCalls({ timezone, today }: { timezone: string; today: string }) {
  const calls = useQuery({ queryKey: ["mcp-calls"], queryFn: () => unwrap(api.GET("/api/v1/mcp-calls", { params: { query: { limit: 200 } } })) });
  if (calls.isPending) return <Pending label="Loading MCP calls" />;
  if (calls.isError) return <Alert severity="error">Could not load MCP calls: {calls.error.message}</Alert>;
  if (calls.data.length === 0) return <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>No MCP call yet.</Typography>;
  return (
    <ByDay<McpCall>
      items={calls.data}
      today={today}
      label="MCP calls"
      day={(c) => localMoment(c.occurred_at, timezone).day}
      render={(c) => (
        <ListItem key={c.id} disableGutters>
          <ListItemText
            primary={
              <>
                <Box component="code" sx={{ fontWeight: 600 }}>
                  {c.tool}
                </Box>{" "}
                {c.ok ? "" : <Chip size="small" color="error" label="Error" sx={{ ml: 1 }} />}
              </>
            }
            secondary={`${localMoment(c.occurred_at, timezone).time} · ${c.client ?? "unknown client"} · ${c.duration_ms} ms${c.error ? ` · ${c.error}` : ""}`}
            slotProps={{ secondary: { sx: { overflowWrap: "anywhere" } } }}
          />
        </ListItem>
      )}
    />
  );
}

const TABS = ["changes", "completed", "mcp"] as const;
type TabName = (typeof TABS)[number];

/** Activity log (SUI-01), completed tasks (SUI-02) and MCP calls (MCP-13). */
export function ActivityPage() {
  const me = useMe();
  const timezone = me.data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone);
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab: TabName = TABS.includes(asked as TabName) ? (asked as TabName) : "changes";
  return (
    <>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600, mb: 1 }}>
        Activity
      </Typography>
      <Tabs value={tab} onChange={(_e, next: TabName) => setParams({ tab: next })} aria-label="Activity views">
        <Tab value="changes" label="Changes" />
        <Tab value="completed" label="Completed" />
        <Tab value="mcp" label="MCP calls" />
      </Tabs>
      {tab === "changes" && <Changes timezone={timezone} today={today} />}
      {tab === "completed" && <Completed timezone={timezone} today={today} />}
      {tab === "mcp" && <McpCalls timezone={timezone} today={today} />}
    </>
  );
}
