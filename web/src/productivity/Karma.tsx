import { Box, Button, LinearProgress, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { Tile } from "./charts";
import { GoalsDialog } from "./GoalsDialog";
import { Section } from "./Section";

export type KarmaData = components["schemas"]["KarmaOut"];

/** Points, level, goals and streaks. Under "tasks": completing a task counts at once. */
export const useKarma = () => useQuery({ queryKey: ["tasks", "karma"], queryFn: () => unwrap(api.GET("/api/v1/karma")) });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** "+12 points in the last 7 days: 14 for tasks, 5 for goals reached, 7 lost on late tasks" */
export function weekPoints(days: KarmaData["days"]): string {
  const sum = (key: "completed" | "bonus" | "late") => days.reduce((total, day) => total + day[key], 0);
  const [completed, bonus, late] = [sum("completed"), sum("bonus"), sum("late")];
  const parts = [completed && `${completed} for tasks`, bonus && `${bonus} for goals reached`, late && `${late} lost on late tasks`].filter(Boolean);
  return `${signed(completed + bonus - late)} points in the last 7 days${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

/** How far a count is from its goal; a goal of 0 is none. */
function Progress({ label, done, goal }: { label: string; done: number; goal: number }) {
  if (goal === 0) return null;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
        <Typography variant="body2">{label}</Typography>
        <Typography variant="body2" color="text.secondary">
          {done >= goal ? `Reached: ${done} of ${goal}` : `${done} of ${goal}`}
        </Typography>
      </Box>
      <LinearProgress variant="determinate" aria-label={label} value={Math.min(100, (done / goal) * 100)} sx={{ height: 8, borderRadius: 4 }} />
    </Box>
  );
}

export function KarmaSection({ data }: { data: KarmaData }) {
  const [editing, setEditing] = useState(false);
  const { goals, daily_streak: days, weekly_streak: weeks } = data;
  const next = data.next_level_points;
  return (
    <Section
      title="Karma"
      action={
        <Button size="small" onClick={() => setEditing(true)}>
          Change goals
        </Button>
      }
    >
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, minmax(0, 220px))" }, gap: 2 }}>
        <Tile label="Karma points" value={data.points.toLocaleString("en-GB")} note={next && data.next_level ? `${data.level}, ${(next - data.points).toLocaleString("en-GB")} to ${data.next_level}` : data.level} />
        {goals.daily > 0 && <Tile label="Daily streak" value={plural(days.current, "day")} note={`Best: ${plural(days.best, "day")}`} />}
        {goals.weekly > 0 && <Tile label="Weekly streak" value={plural(weeks.current, "week")} note={`Best: ${plural(weeks.best, "week")}`} />}
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 338px))" }, gap: 2, mt: 2 }}>
        <Progress label="Today's goal" done={data.today_count} goal={goals.daily} />
        <Progress label="This week's goal" done={data.week_count} goal={goals.weekly} />
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {weekPoints(data.days)}.
      </Typography>
      {editing && <GoalsDialog goals={goals} onClose={() => setEditing(false)} />}
    </Section>
  );
}
