import { Alert, Box, Button, CircularProgress, Link, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { shortDay } from "../tasks/format";
import { Bars, Columns, Tile } from "./charts";
import { KarmaSection, useKarma, type KarmaData } from "./Karma";
import { Section } from "./Section";

type Productivity = components["schemas"]["ProductivityOut"];

const count = (n: number) => `${n} task${n === 1 ? "" : "s"}`;

/** "3 more than last week"; the week in progress is compared to the whole last one. */
export function compared(current: number, previous: number): string {
  if (current === previous) return "as many as last week";
  return current > previous ? `${current - previous} more than last week` : `${previous - current} to reach last week`;
}

function Days({ days, goal }: { days: Productivity["days"]; goal: number }) {
  const [table, setTable] = useState(false);
  return (
    <Section
      title="Completed per day"
      action={
        <Button size="small" onClick={() => setTable(!table)}>
          {table ? "Show as chart" : "Show as table"}
        </Button>
      }
    >
      {table ? (
        <Table size="small" aria-label="Completed per day" sx={{ maxWidth: 360 }}>
          <TableHead>
            <TableRow>
              <TableCell>Day</TableCell>
              <TableCell align="right">Tasks</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {[...days].reverse().map((d) => (
              <TableRow key={d.day}>
                <TableCell>{shortDay(d.day)}</TableCell>
                <TableCell align="right">{d.count}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Columns label="Completed per day" goal={goal > 0 ? { value: goal, name: "Goal" } : undefined} columns={days.map((d, index) => ({ key: d.day, value: d.count, tick: index % 7 === 0 ? shortDay(d.day).slice(4) : "", title: `${shortDay(d.day)}: ${count(d.count)}` }))} />
      )}
    </Section>
  );
}

function Counts({ data, karma }: { data: Productivity; karma: KarmaData | undefined }) {
  const total = data.weeks.reduce((sum, w) => sum + w.count, 0);
  const [previous, current] = data.weeks.slice(-2).map((w) => w.count);
  return (
    <>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, minmax(0, 220px))" }, gap: 2 }}>
        <Tile label="Completed today" value={data.days.at(-1)?.count ?? 0} />
        <Tile label="This week" value={current} note={compared(current, previous)} />
        <Tile label={`Last ${data.weeks.length} weeks`} value={total} />
      </Box>
      {karma && <KarmaSection data={karma} />}
      <Days days={data.days} goal={karma?.goals.daily ?? 0} />
      <Section title="By week">
        <Bars label="Completed per week" rows={[...data.weeks].reverse().map((w, index) => ({ key: w.start, value: w.count, name: index === 0 ? "This week" : index === 1 ? "Last week" : `From ${shortDay(w.start).slice(4)}` }))} />
      </Section>
      <Section title="By project">
        {data.projects.length === 0 ? (
          <Typography color="text.secondary">Nothing completed in these weeks yet.</Typography>
        ) : (
          <Bars
            label="Completed per project"
            rows={data.projects.map((p) => ({
              key: p.project_id ?? "deleted",
              value: p.count,
              name: p.project_id ? (
                <Link component={RouterLink} to={`/projects/${p.project_id}`} color="inherit" underline="hover">
                  {p.name}
                </Link>
              ) : (
                p.name
              ),
            }))}
          />
        )}
      </Section>
    </>
  );
}

/** What was completed, by day, week and project (SUI-04), and Karma (SUI-03). */
export function ProductivityPage() {
  // Under "tasks": completing a task anywhere counts at once.
  const query = useQuery({ queryKey: ["tasks", "productivity"], queryFn: () => unwrap(api.GET("/api/v1/productivity")) });
  const karma = useKarma();
  return (
    <>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600, mb: 2 }}>
        Productivity
      </Typography>
      {query.isPending && <CircularProgress aria-label="Loading productivity" />}
      {query.isError && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => query.refetch()}>Retry</Button>}>
          Could not load productivity: {query.error.message}
        </Alert>
      )}
      {karma.isError && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => karma.refetch()}>Retry</Button>}>
          Could not load Karma: {karma.error.message}
        </Alert>
      )}
      {query.isSuccess && <Counts data={query.data} karma={karma.data} />}
    </>
  );
}
