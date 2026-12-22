import { Alert, Box, CircularProgress, List, ListItem, ListItemButton, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { Draggable } from "@fullcalendar/react/interaction";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type Ref } from "react";
import type { Project, Task } from "../api/client";
import { projectTree } from "../app/projects";
import { dueLabel, isOverdue, plainTitle } from "../tasks/format";
import { fetchUnscheduled, taskKeys, type CalendarSource } from "../tasks/useTasks";
import { DEFAULT_MINUTES } from "./entries";

const ITEM = "data-plan-task";

/**
 * Tasks without a time (VUE-04), to drag to an hour or a day of the calendar, or back
 * from it. On a touch screen, a long press starts the drag. A click opens the task.
 */
export function PlanningPanel({ source, projects, today, onOpen, ref }: { source: CalendarSource; projects: Map<string, Project>; today: string; onOpen: (id: string) => void; ref?: Ref<HTMLElement> }) {
  const query = useQuery({ queryKey: taskKeys.unscheduled(source), queryFn: () => fetchUnscheduled(source) });
  const [projectId, setProjectId] = useState("");
  const [label, setLabel] = useState("");
  const list = useRef<HTMLDivElement>(null);

  // The drag reads the tasks from here, so it is set up only once.
  const tasks = useRef<Task[]>([]);
  useEffect(() => {
    tasks.current = query.data ?? [];
  }, [query.data]);
  useEffect(() => {
    const draggable = new Draggable(list.current!, {
      itemSelector: `[${ITEM}]`,
      longPressDelay: 300,
      eventData: (element) => {
        const task = tasks.current.find((t) => t.id === element.getAttribute(ITEM));
        if (!task) return { create: false };
        return { title: plainTitle(task.content), duration: { minutes: task.duration_minutes ?? DEFAULT_MINUTES }, extendedProps: { task, projected: false, deadline: false, barColor: "var(--mui-palette-primary-main)" } };
      },
    });
    return () => draggable.destroy();
  }, []);

  const all = query.data ?? [];
  const shown = all.filter((t) => (!projectId || t.project_id === projectId) && (!label || t.labels.includes(label)));
  const used = new Set(all.map((t) => t.project_id));
  const inbox = [...projects.values()].filter((p) => p.is_inbox);
  const projectChoices = [...inbox, ...projectTree([...projects.values()])].filter((p) => used.has(p.id) || p.id === projectId);
  const labels = [...new Set([...all.flatMap((t) => t.labels), ...(label ? [label] : [])])].sort();

  return (
    <Box component="section" ref={ref} aria-label="To plan" sx={{ width: { xs: "100%", md: 260 }, height: { xs: 180, md: "auto" }, flexShrink: 0, display: "flex", flexDirection: "column", border: 1, borderColor: "divider", borderRadius: 1 }}>
      <Stack direction="row" spacing={1} sx={{ p: 1, alignItems: "center" }}>
        {!source.projectId && (
          <TextField select size="small" fullWidth label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <MenuItem value="">All</MenuItem>
            {projectChoices.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField select size="small" fullWidth label="Label" value={label} onChange={(e) => setLabel(e.target.value)}>
          <MenuItem value="">All</MenuItem>
          {labels.map((name) => (
            <MenuItem key={name} value={name}>
              @{name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ px: 1.5, pb: 0.5 }}>
        Tasks without a time. Drag them to the calendar, or back here.
      </Typography>
      <Box ref={list} sx={{ overflowY: "auto", flexGrow: 1 }}>
        {query.isPending && <CircularProgress size={24} aria-label="Loading tasks to plan" sx={{ display: "block", mx: "auto", my: 2 }} />}
        {query.isError && <Alert severity="error">Could not load tasks: {query.error.message}</Alert>}
        {query.isSuccess && shown.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: "center" }}>
            Every task has a time.
          </Typography>
        )}
        <List dense disablePadding aria-label="Tasks to plan">
          {shown.map((task) => (
            <ListItem key={task.id} disablePadding>
              <ListItemButton {...{ [ITEM]: task.id }} onClick={() => onOpen(task.id)} sx={{ display: "block", cursor: "grab", py: 0.5, px: 1.5, WebkitTouchCallout: "none", userSelect: "none" }}>
                <Typography variant="body2" noWrap>
                  {plainTitle(task.content)}
                </Typography>
                <Typography variant="caption" noWrap component="div" color="text.secondary">
                  {task.due_date && (
                    <Box component="span" sx={{ color: isOverdue(task, today) ? "error.main" : "success.main", mr: 1 }}>
                      {dueLabel(task, today)}
                    </Box>
                  )}
                  {projects.get(task.project_id)?.name}
                </Typography>
              </ListItemButton>
            </ListItem>
          ))}
        </List>
      </Box>
    </Box>
  );
}
