import { Alert, Box, Button, CircularProgress, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { copy } from "../offline/copy";
import { useOffline } from "../offline/network";
import { useAsOf } from "../offline/OfflineNotice";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { isoToday } from "../tasks/format";
import { LazyCalendar } from "../calendar/LazyCalendar";
import { GroupBoard } from "../board/GroupBoard";
import { TaskTable } from "../table/TaskTable";
import { TaskList } from "../tasks/TaskList";
import { ViewBar } from "../views/ViewBar";
import { useViewOptions, type ViewOptions } from "../views/viewOptions";
import { filterKeys, queryProblem, runFilter } from "./filters";
import { QueryProblemText } from "./QueryProblemText";

type Options = [ViewOptions, (change: Partial<ViewOptions>) => void];

/** The layout, remembered for one filter or label. */
export const useFilterOptions = (view: string): Options => useViewOptions(view);

/** The view bar of a filter or a label: the query filters already, so only the layout. */
export function FilterViewBar({ options: [options, onChange] }: { options: Options }) {
  return (
    <ViewBar options={options} onChange={onChange} fields={options.layout === "calendar" ? ["filter", "color"] : options.layout === "table" ? ["filter"] : []} calendar layout={options.layout} onLayout={(layout) => onChange({ layout })} board={options.board ?? "priority"} />
  );
}

/** The tasks a query finds: lists, a board, a table or a calendar. */
export function FilterResults(props: { query: string; label: string; options?: Options }) {
  if (props.options?.[0].layout !== "calendar") {
    return (
      <>
        <KeptResult query={props.query} />
        <FoundTasks {...props} />
      </>
    );
  }
  const [options, onChange] = props.options;
  return <LazyCalendar key={props.query} label={`${props.label} calendar`} source={{ query: props.query }} options={options} onChange={onChange} />;
}

/** Offline, a filter shows what it found last: says when. */
function KeptResult({ query }: { query: string }) {
  const at = copy.results.get(query)?.at;
  const asOf = useAsOf(at);
  if (!useOffline() || at === undefined) return null;
  return (
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
      Last known result, from {asOf}. New matches show once you are online.
    </Typography>
  );
}

/** One titled list per comma-separated part of the query, or one board or table. */
function FoundTasks({ query, label, options }: { query: string; label: string; options?: Options }) {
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
  if (options?.[0].layout === "board") {
    return (
      <GroupBoard
        label={label}
        tasks={result.data.flatMap((group) => group.tasks)}
        by={options[0].board ?? "priority"}
        options={options[0]}
        onChange={options[1]}
        today={today}
        projects={projects}
        above={20}
      />
    );
  }
  if (options?.[0].layout === "table") {
    // The query decides about completed tasks.
    return (
      <TaskTable
        label={label}
        tasks={result.data.flatMap((group) => group.tasks)}
        today={today}
        options={{ ...options[0], showCompleted: true }}
        onChange={options[1]}
        projects={projects}
        empty="No task matches."
      />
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
