import { Alert, Box, LinearProgress, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { api, unwrap, type Task } from "../api/client";
import { projectTree, useProjects } from "../app/projects";
import { dayLabel } from "../tasks/format";
import { PickerField } from "../tasks/PickerField";
import { TaskList } from "../tasks/TaskList";
import { localMoment, Pending } from "./ActivityPage";

const PERIODS = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];
const DEFAULT_DAYS = 30;
/** The longest period the API answers for. */
const MAX_DAYS = 366;
const DAY = 86_400_000;

/** Days from `from` to `to`, both included. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
const shift = (day: string, by: number) => new Date(Date.parse(day) + by * DAY).toISOString().slice(0, 10);
const isDay = (value: string | null): value is string => /^\d{4}-\d\d-\d\d$/.test(value ?? "") && !Number.isNaN(Date.parse(value ?? ""));

/** The tasks completed over a period, in all the projects or in one (SUI-02). Both choices are in the address. */
export function Completed({ timezone, today }: { timezone: string; today: string }) {
  const [params, setParams] = useSearchParams();
  const change = (values: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });

  const all = useProjects().data ?? [];
  const projects = new Map(all.map((p) => [p.id, p]));
  const inbox = all.find((p) => p.is_inbox);
  const project = params.get("project") ?? "";
  const [from, to] = [params.get("from"), params.get("to")];
  const dates = isDay(from) && isDay(to) ? { from, to } : null;
  const days = PERIODS.find((p) => String(p.days) === params.get("days"))?.days ?? DEFAULT_DAYS;
  const length = dates ? daysBetween(dates.from, dates.to) : days;
  const problem = length < 1 ? "The first day is after the last one." : length > MAX_DAYS ? "Choose a period of one year at most." : null;

  const found = useQuery({
    queryKey: ["tasks", "completed", dates?.from ?? null, length, project],
    queryFn: () => unwrap(api.GET("/api/v1/views/completed", { params: { query: { days: length, start: dates?.from, project_id: project || undefined } } })),
    enabled: problem === null,
    placeholderData: keepPreviousData,
  });

  const byDay = new Map<string, Task[]>();
  for (const task of found.data ?? []) {
    const day = localMoment(task.completed_at ?? task.updated_at, timezone).day;
    byDay.set(day, [...(byDay.get(day) ?? []), task]);
  }
  const count = found.data?.length ?? 0;
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", mt: 2 }}>
        <TextField
          select
          size="small"
          label="Period"
          value={dates ? "dates" : days}
          onChange={(e) =>
            change(e.target.value === "dates" ? { days: null, from: shift(today, 1 - days), to: today } : { days: String(e.target.value), from: null, to: null })
          }
          sx={{ minWidth: 160 }}
        >
          {PERIODS.map((p) => (
            <MenuItem key={p.days} value={p.days}>
              {p.label}
            </MenuItem>
          ))}
          <MenuItem value="dates">Choose dates</MenuItem>
        </TextField>
        {dates && (
          <>
            <PickerField label="From" type="date" value={dates.from} onSave={(day) => day && change({ from: day })} sx={{ width: 160 }} />
            <PickerField label="To" type="date" value={dates.to} onSave={(day) => day && change({ to: day })} sx={{ width: 160 }} />
          </>
        )}
        <TextField
          select
          size="small"
          label="Project"
          // Until the projects are here, the one of the address has no name to show.
          value={projects.has(project) ? project : ""}
          onChange={(e) => change({ project: e.target.value })}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="">All projects</MenuItem>
          {inbox && <MenuItem value={inbox.id}>Inbox</MenuItem>}
          {projectTree(all).map((p) => (
            <MenuItem key={p.id} value={p.id} sx={{ pl: 2 + p.depth * 2 }}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {problem && <Alert severity="warning" sx={{ mt: 2 }}>{problem}</Alert>}
      {!problem && found.isPending && <Pending label="Loading completed tasks" />}
      {!problem && found.isError && <Alert severity="error" sx={{ mt: 2 }}>Could not load completed tasks: {found.error.message}</Alert>}
      {!problem && found.isSuccess && (
        <>
          {/* Until the answer comes, the list is still the one of the previous choice: say so. */}
          <Box sx={{ height: 4, mt: 2 }}>{found.isPlaceholderData && <LinearProgress aria-label="Loading completed tasks" />}</Box>
          <Typography role="status" color="text.secondary" sx={{ mt: 1 }}>
            {found.isPlaceholderData ? "Loading completed tasks…" : count === 0 ? "Nothing completed over this period." : `${count} task${count === 1 ? "" : "s"} completed`}
          </Typography>
          <Box aria-busy={found.isPlaceholderData} sx={{ opacity: found.isPlaceholderData ? 0.5 : 1 }}>
            {[...byDay].map(([day, tasks]) => (
              <section key={day} aria-label={dayLabel(day, today)}>
                <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mt: 3, mb: 0.5 }}>
                  {dayLabel(day, today)} · {tasks.length}
                </Typography>
                <TaskList label={`Completed ${dayLabel(day, today)}`} tasks={tasks} today={today} projects={projects} />
              </section>
            ))}
          </Box>
        </>
      )}
    </>
  );
}
