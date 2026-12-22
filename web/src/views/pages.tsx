import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useParams } from "react-router";
import { api, unwrap, type Project, type Task } from "../api/client";
import { useProjects, useSetViewStyle, type ViewStyle } from "../app/projects";
import { useMe } from "../app/session";
import { LazyCalendar } from "../calendar/LazyCalendar";
import { GroupBoard } from "../board/GroupBoard";
import { ProjectBoard } from "../board/ProjectBoard";
import { ProjectComments } from "../comments/ProjectComments";
import { InboxMenu } from "../projects/InboxMenu";
import { ProjectInsights } from "../projects/ProjectInsights";
import { ProjectMenu } from "../projects/ProjectMenu";
import { ProjectTasks } from "../sections/ProjectTasks";
import { addDays, isoToday, shortDay } from "../tasks/format";
import { useTaskActions } from "../tasks/TaskActions";
import { TaskTable } from "../table/TaskTable";
import { TaskList } from "../tasks/TaskList";
import { fetchInbox, fetchProjectTasks, fetchToday, fetchUpcoming, taskKeys } from "../tasks/useTasks";
import { VacationBanner } from "../vacation/VacationBanner";
import { ViewBar, type Field } from "./ViewBar";
import { dayHeading, filterTasks, groupTasks, isManual, sortTasks, useViewOptions, type ViewOptions } from "./viewOptions";

function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <Stack direction="row" sx={{ alignItems: "flex-start", justifyContent: "space-between", mb: 1 }}>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600 }}>
        {children}
      </Typography>
      {actions && <Stack direction="row">{actions}</Stack>}
    </Stack>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mt: 3, mb: 0.5 }}>
      {children}
    </Typography>
  );
}

/** Loading and error states shared by the task views; renders `children` once loaded. */
function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.isPending) {
    return (
      <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
        <CircularProgress aria-label="Loading tasks" />
      </Box>
    );
  }
  if (query.isError) {
    return (
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => query.refetch()}>Retry</Button>}>
        Could not load tasks: {query.error.message}
      </Alert>
    );
  }
  return <>{children(query.data)}</>;
}

function Empty({ children }: { children: string }) {
  return (
    <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
      {children}
    </Typography>
  );
}

function useToday(): string {
  const me = useMe();
  return isoToday(me.data?.timezone ?? "Europe/Brussels");
}

function useProjectMap(): Map<string, Project> {
  const projects = useProjects();
  return new Map((projects.data ?? []).map((p) => [p.id, p]));
}

/** Tasks filtered, sorted and grouped by the view's options, as flat lists. */
function GroupedTasks({ tasks, options, today, label, projects, empty }: { tasks: Task[]; options: ViewOptions; today: string; label: string; projects?: Map<string, Project>; empty: string }) {
  const shown = sortTasks(filterTasks(tasks, options), options.sort, projects);
  if (shown.length === 0) return <Empty>{empty}</Empty>;
  const groups = groupTasks(shown, options.group, today, projects);
  return (
    <>
      {groups.map((group) => (
        <section key={group.key} aria-label={group.title || label}>
          {group.title && <SectionTitle>{group.title}</SectionTitle>}
          <TaskList label={group.title ? `${group.title} tasks` : label} tasks={group.tasks} today={today} projects={projects} />
        </section>
      ))}
    </>
  );
}

/** Completed tasks at the end of a view, when the view shows them (VUE-07). */
function CompletedTasks({ tasks, today, projects }: { tasks: Task[]; today: string; projects?: Map<string, Project> }) {
  if (tasks.length === 0) return null;
  return (
    <section aria-label="Completed">
      <SectionTitle>Completed</SectionTitle>
      <TaskList label="Completed tasks" tasks={tasks} today={today} projects={projects} />
    </section>
  );
}

const isBoard = (project?: Project) => project?.view_style === "board";
const isTable = (project?: Project) => project?.view_style === "table";
const isCalendar = (project?: Project) => project?.view_style === "calendar";

/** The options of each layout: a board has its own columns, and a table sorts by its headers. */
const LAYOUT_FIELDS = {
  list: undefined,
  board: ["sort", "completed", "filter"],
  table: ["completed", "filter"],
  calendar: ["completed", "filter", "color"],
} satisfies Record<ViewStyle, Field[] | undefined>;

/** The view bar of the Inbox or a project. */
function ProjectViewBar({ project, options, onChange }: { project?: Project; options: ViewOptions; onChange: (change: Partial<ViewOptions>) => void }) {
  const setViewStyle = useSetViewStyle();
  const layout = isCalendar(project) ? "calendar" : isTable(project) ? "table" : isBoard(project) ? "board" : "list";
  return (
    <ViewBar
      options={options}
      onChange={onChange}
      fields={LAYOUT_FIELDS[layout]}
      calendar
      layout={layout}
      onLayout={(viewStyle) => project && setViewStyle.mutate({ project, viewStyle })}
    />
  );
}

/**
 * Inbox or project tasks: a board, a table, or a list with sections and drag and drop in manual
 * order, or grouped lists.
 */
function ProjectView({ project, label, tasks, options, onChange, today, empty }: { project: Project; label: string; tasks: Task[]; options: ViewOptions; onChange: (change: Partial<ViewOptions>) => void; today: string; empty: string }) {
  const projects = useProjectMap();
  const open = tasks.filter((t) => !t.is_completed);
  const done = tasks.filter((t) => t.is_completed);
  if (isBoard(project)) {
    return <ProjectBoard projectId={project.id} label={label} tasks={tasks} options={options} onChange={onChange} today={today} projects={projects} />;
  }
  if (isTable(project)) {
    return <TaskTable label={label} tasks={tasks} today={today} options={options} onChange={onChange} projects={projects} empty={empty} />;
  }
  if (isManual(options)) {
    return (
      <>
        <ProjectTasks projectId={project.id} label={label} tasks={open} today={today} empty={empty} />
        {options.showCompleted && <CompletedTasks tasks={done} today={today} />}
      </>
    );
  }
  return <GroupedTasks tasks={tasks} options={options} today={today} label={label} projects={projects} empty={empty} />;
}

export function InboxPage() {
  const today = useToday();
  const inbox = useProjects().data?.find((p) => p.is_inbox);
  const [options, setOptions] = useViewOptions("inbox");
  const query = useQuery({ queryKey: taskKeys.inbox(options.showCompleted), queryFn: () => fetchInbox(options.showCompleted), enabled: !isCalendar(inbox) });
  return (
    <>
      <PageTitle actions={inbox && <InboxMenu inbox={inbox} />}>Inbox</PageTitle>
      <ProjectViewBar project={inbox} options={options} onChange={setOptions} />
      {inbox && isCalendar(inbox) ? (
        <LazyCalendar key={inbox.id} label="Inbox calendar" source={{ projectId: inbox.id }} options={options} onChange={setOptions} />
      ) : (
      <Loaded query={query}>
        {(tasks) =>
          inbox ? <ProjectView project={inbox} label="Inbox tasks" tasks={tasks} options={options} onChange={setOptions} today={today} empty="Your Inbox is empty." /> : null
        }
      </Loaded>
      )}
    </>
  );
}

/** "Reschedule" on an overdue section: every overdue task to today (PLA-05). */
function RescheduleOverdue({ tasks }: { tasks: Task[] }) {
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  const move = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/views/today/reschedule-overdue")),
    onSuccess: (moved) =>
      offerUndo(`${moved.length} task(s) moved to today`, () =>
        Promise.all(
          tasks.map((t) =>
            unwrap(api.PATCH("/api/v1/tasks/{task_id}", { params: { path: { task_id: t.id } }, body: { due_date: t.due_date } })),
          ),
        ),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
  return (
    <Button size="small" disabled={move.isPending} onClick={() => move.mutate()}>
      Reschedule to today
    </Button>
  );
}

function OverdueSection({ tasks, today, projects }: { tasks: Task[]; today: string; projects: Map<string, Project> }) {
  if (tasks.length === 0) return null;
  return (
    <section aria-label="Overdue">
      <Stack direction="row" sx={{ alignItems: "baseline", justifyContent: "space-between" }}>
        <SectionTitle>Overdue</SectionTitle>
        <RescheduleOverdue tasks={tasks} />
      </Stack>
      <TaskList label="Overdue tasks" tasks={tasks} today={today} projects={projects} />
    </section>
  );
}

export function TodayPage() {
  const [options, setOptions] = useViewOptions("today");
  const board = options.board ?? "priority";
  const query = useQuery({ queryKey: taskKeys.today(options.showCompleted), queryFn: () => fetchToday(options.showCompleted) });
  const byId = useProjectMap();
  const day = useToday();
  return (
    <>
      <PageTitle>Today</PageTitle>
      <VacationBanner today={day} />
      <ViewBar
        options={options}
        onChange={setOptions}
        fields={LAYOUT_FIELDS[options.layout]}
        layout={options.layout}
        onLayout={(layout) => setOptions({ layout })}
        board={board}
      />
      <Loaded query={query}>
        {({ day, overdue, today, completed }) =>
          options.layout === "board" ? (
            // By date, only the days this page holds: a card dropped further would vanish.
            <GroupBoard
              label="Tasks due today"
              tasks={[...overdue, ...today, ...(options.showCompleted ? completed : [])]}
              by={board}
              options={options}
              onChange={setOptions}
              today={day}
              days={[day]}
              projects={byId}
            />
          ) : options.layout === "table" ? (
            <TaskTable label="Tasks due today" tasks={[...overdue, ...today, ...(options.showCompleted ? completed : [])]} today={day} options={options} onChange={setOptions} projects={byId} empty="Nothing due today." />
          ) : isManual(options) ? (
            <>
              <OverdueSection tasks={overdue} today={day} projects={byId} />
              <section aria-label="Today">
                <SectionTitle>{shortDay(day)} · Today</SectionTitle>
                {today.length ? <TaskList label="Tasks due today" tasks={today} today={day} projects={byId} /> : <Empty>Nothing else due today.</Empty>}
              </section>
              {options.showCompleted && <CompletedTasks tasks={completed} today={day} projects={byId} />}
            </>
          ) : (
            <GroupedTasks
              tasks={[...overdue, ...today, ...(options.showCompleted ? completed : [])]}
              options={options}
              today={day}
              label="Tasks due today"
              projects={byId}
              empty="No task matches the view options."
            />
          )
        }
      </Loaded>
    </>
  );
}

const UPCOMING_DAYS = 14;

/** Tasks day by day, overdue ones first (VUE-01); filters apply, two weeks at a time. */
export function UpcomingPage() {
  const today = useToday();
  const [start, setStart] = useState(today);
  const [options, setOptions] = useViewOptions("upcoming");
  const board = options.board ?? "date";
  const query = useQuery({ queryKey: taskKeys.upcoming(start, UPCOMING_DAYS), queryFn: () => fetchUpcoming(start, UPCOMING_DAYS) });
  const byId = useProjectMap();
  const filter = (tasks: Task[]) => filterTasks(tasks, options);
  return (
    <>
      <PageTitle>Upcoming</PageTitle>
      <ViewBar options={options} onChange={setOptions} fields={["filter"]} layout={options.layout} onLayout={(layout) => setOptions({ layout })} board={board} />
      <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
        <Button size="small" disabled={start <= today} onClick={() => setStart(addDays(start, -UPCOMING_DAYS) < today ? today : addDays(start, -UPCOMING_DAYS))}>
          Previous
        </Button>
        <Button size="small" disabled={start === today} onClick={() => setStart(today)}>
          Today
        </Button>
        <Button size="small" onClick={() => setStart(addDays(start, UPCOMING_DAYS))}>
          Next 2 weeks
        </Button>
      </Stack>
      <Loaded query={query}>
        {({ overdue, days }) =>
          options.layout === "board" ? (
            <GroupBoard
              label="Upcoming tasks"
              tasks={[...overdue, ...days.flatMap((d) => d.tasks)]}
              by={board}
              options={options}
              onChange={setOptions}
              today={today}
              days={days.map((d) => d.day)}
              projects={byId}
              above={40}
            />
          ) : options.layout === "table" ? (
            <TaskTable label="Upcoming tasks" tasks={[...overdue, ...days.flatMap((d) => d.tasks)]} today={today} options={options} onChange={setOptions} projects={byId} empty="No tasks in these two weeks." />
          ) : (
          <>
            <OverdueSection tasks={filter(overdue)} today={today} projects={byId} />
            {days.map(({ day, tasks }) => (
              <section key={day} aria-label={dayHeading(day, today)}>
                <SectionTitle>{dayHeading(day, today)}</SectionTitle>
                {filter(tasks).length ? (
                  <TaskList label={`Tasks of ${shortDay(day)}`} tasks={filter(tasks)} today={today} projects={byId} />
                ) : (
                  <Typography variant="body2" color="text.disabled" sx={{ py: 0.5 }}>
                    No tasks
                  </Typography>
                )}
              </section>
            ))}
          </>
          )
        }
      </Loaded>
    </>
  );
}

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const today = useToday();
  const projects = useProjects();
  const project = projects.data?.find((p) => p.id === projectId);
  const [options, setOptions] = useViewOptions(`project:${projectId}`);
  const query = useQuery({
    queryKey: taskKeys.project(projectId, options.showCompleted),
    queryFn: () => fetchProjectTasks(projectId, options.showCompleted),
    enabled: project !== undefined && !isCalendar(project),
  });
  if (projects.isSuccess && !project) return <PageTitle>Project not found</PageTitle>;
  if (!project) return null;
  return (
    <>
      <PageTitle
        actions={
          <>
            <ProjectComments project={project} />
            <ProjectMenu project={project} />
          </>
        }
      >{project.name}</PageTitle>
      {project.description && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {project.description}
        </Typography>
      )}
      {/* Not the same key as the calendar below: React would leave copies behind. */}
      <ProjectInsights key={`insights-${project.id}`} projectId={project.id} today={today} />
      <ProjectViewBar project={project} options={options} onChange={setOptions} />
      {isCalendar(project) ? (
        <LazyCalendar key={project.id} label={`${project.name} calendar`} source={{ projectId: project.id }} options={options} onChange={setOptions} />
      ) : (
      <Loaded query={query}>
        {(tasks) => (
          <ProjectView project={project} label={`${project.name} tasks`} tasks={tasks} options={options} onChange={setOptions} today={today} empty="No open tasks in this project." />
        )}
      </Loaded>
      )}
    </>
  );
}

/** Every task with a date on one calendar (VUE-02). */
export function CalendarPage() {
  const [options, setOptions] = useViewOptions("calendar");
  return (
    <>
      <PageTitle>Calendar</PageTitle>
      <ViewBar options={options} onChange={setOptions} fields={["completed", "filter", "color"]} />
      <LazyCalendar label="All tasks" options={options} onChange={setOptions} />
    </>
  );
}
