import { Alert, Box, Button, CircularProgress, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { isoToday } from "../tasks/format";
import { TaskList } from "../tasks/TaskList";
import { filterKeys, queryProblem, runFilter } from "./filters";
import { QueryProblemText } from "./QueryProblemText";

/** The tasks a query finds: one titled list per comma-separated part. */
export function FilterResults({ query, label }: { query: string; label: string }) {
  const me = useMe();
  const today = isoToday(me.data?.timezone ?? "Europe/Brussels");
  const projects = new Map((useProjects().data ?? []).map((p) => [p.id, p]));
  const result = useQuery({ queryKey: filterKeys.run(query), queryFn: () => runFilter(query), retry: false });
  if (result.isPending) {
    return (
      <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
        <CircularProgress aria-label="Loading tasks" />
      </Box>
    );
  }
  if (result.isError) {
    const problem = queryProblem(result.error);
    if (problem) return <QueryProblemText query={query} problem={problem} />;
    return (
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => result.refetch()}>Retry</Button>}>
        Could not load tasks: {result.error.message}
      </Alert>
    );
  }
  const several = result.data.length > 1;
  return (
    <>
      {result.data.map((group, index) => (
        <section key={index} aria-label={several ? group.query : label}>
          {several && (
            <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mt: 3, mb: 0.5 }}>
              {group.query}
            </Typography>
          )}
          {group.tasks.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: several ? 1 : 4, textAlign: several ? "left" : "center" }}>
              No task matches.
            </Typography>
          ) : (
            <TaskList label={several ? `${group.query} tasks` : label} tasks={group.tasks} today={today} projects={projects} />
          )}
        </section>
      ))}
    </>
  );
}
