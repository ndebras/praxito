import { Alert, Box, Button, Collapse, LinearProgress, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import { compared } from "../productivity/compared";
import { useOffline } from "../offline/network";
import { TaskList } from "../tasks/TaskList";

/** Progress of a project, this week against the last one, and its tasks at risk (SUI-05). */
export function ProjectInsights({ projectId, today }: { projectId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const offline = useOffline();
  // Under "tasks": every change to a task refreshes it.
  const query = useQuery({
    queryKey: ["tasks", "insights", projectId],
    queryFn: () => unwrap(api.GET("/api/v1/projects/{project_id}/insights", { params: { path: { project_id: projectId } } })),
    // Changes to tasks wait for the queries of "tasks": this one must not hold them up.
    retry: false,
  });
  if (offline) return null;
  if (query.isError) {
    return (
      <Alert severity="error" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => query.refetch()}>Retry</Button>}>
        Could not load the progress: {query.error.message}
      </Alert>
    );
  }
  if (!query.data || query.data.total === 0) return null;
  const { completed, total, percent, at_risk: risky, this_week, last_week } = query.data;
  const shown = open && risky.length > 0;
  return (
    <Box component="section" aria-label="Insights" sx={{ mb: 1 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 2, minHeight: 32 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <LinearProgress variant="determinate" value={percent} aria-label="Progress" sx={{ width: 96, height: 6, borderRadius: 3 }} />
          <Typography variant="body2">
            {percent}% ({completed} of {total})
          </Typography>
        </Box>
        {this_week + last_week > 0 && (
          <Typography variant="body2" color="text.secondary">
            {this_week} completed this week, {compared(this_week, last_week)}
          </Typography>
        )}
        {risky.length > 0 && (
          <Button size="small" color="error" aria-expanded={shown} onClick={() => setOpen(!open)}>
            {risky.length} at risk
          </Button>
        )}
      </Box>
      <Collapse in={shown} unmountOnExit>
        <Typography variant="caption" color="text.secondary">
          Overdue, or with a deadline past or within 48 hours
        </Typography>
        <TaskList label="Tasks at risk" tasks={risky} today={today} />
      </Collapse>
    </Box>
  );
}
