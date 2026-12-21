import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import RepeatIcon from "@mui/icons-material/Repeat";
import { Alert, Box, Button, IconButton, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import FullCalendar, { useCalendarController, type EventDisplayInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import classicTheme from "@fullcalendar/react/themes/classic";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { useLabels } from "../filters/filters";
import { useOpenTask } from "../tasks/TaskDetail";
import { fetchCalendar, taskKeys, type CalendarSource } from "../tasks/useTasks";
import { filterTasks, type CalendarSpan, type ViewOptions } from "../views/viewOptions";
import { toEvents, type CalendarEvent } from "./entries";
import "./calendar.css";

const plugins = [dayGridPlugin, timeGridPlugin, interactionPlugin, classicTheme];
const HOURS = { hour: "2-digit", minute: "2-digit", hour12: false } as const;

function viewName(span: CalendarSpan, phone: boolean): string {
  if (span === "month") return "dayGridMonth";
  if (span === "day") return "timeGridDay";
  return phone ? "timeGridThreeDays" : "timeGridWeek";
}

/** The inside of a block: a bar in the task's color, its time and its title. */
function Block({ info }: { info: EventDisplayInfo }) {
  const { task, projected, barColor } = info.event.extendedProps as CalendarEvent["extendedProps"];
  return (
    <span className={info.view.type.startsWith("dayGrid") || info.event.allDay ? "praxis-block praxis-block-line" : "praxis-block"} style={{ borderColor: barColor }}>
      {info.timeText && <span className="praxis-block-time">{info.timeText}</span>}
      <span className={task.is_completed ? "praxis-block-done" : undefined}>{info.event.title}</span>
      {projected && <RepeatIcon titleAccess="Later date of a recurring task" sx={{ fontSize: 12, ml: 0.5, verticalAlign: "middle" }} />}
    </span>
  );
}

/**
 * Tasks on a calendar (VUE-02): a day, a week (three days on phones) or a month. The
 * next dates of recurring tasks show faded. A click opens the task.
 */
export default function TaskCalendar({ label, source = {}, options, onChange }: { label: string; source?: CalendarSource; options: ViewOptions; onChange: (change: Partial<ViewOptions>) => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const timeZone = useMe().data?.timezone ?? "Europe/Brussels";
  const controller = useCalendarController();
  const [range, setRange] = useState<{ start: string; days: number } | null>(null);
  const [, openTask] = useOpenTask();
  const projects = new Map((useProjects().data ?? []).map((p) => [p.id, p]));
  const labels = new Map((useLabels().data ?? []).map((l) => [l.name.toLowerCase(), l.color]));

  const request = { ...source, start: range?.start ?? "", days: range?.days ?? 1, completed: options.showCompleted };
  const query = useQuery({
    queryKey: taskKeys.calendar(request),
    queryFn: () => fetchCalendar(request),
    enabled: range !== null,
    placeholderData: keepPreviousData,
  });
  const events = query.data ? toEvents(query.data, filterTasks(query.data.tasks, options), options.color, { projects, labels }) : [];

  const show = (span: CalendarSpan) => {
    onChange({ span });
    controller.changeView(viewName(span, phone));
  };
  return (
    <section aria-label={label}>
      <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1, mb: 1 }}>
        <Button size="small" variant="outlined" onClick={() => controller.today()}>
          Today
        </Button>
        <Box sx={{ flexShrink: 0 }}>
          <IconButton size="small" aria-label="Previous" onClick={() => controller.prev()}>
            <ChevronLeftIcon />
          </IconButton>
          <IconButton size="small" aria-label="Next" onClick={() => controller.next()}>
            <ChevronRightIcon />
          </IconButton>
        </Box>
        <Typography variant="subtitle1" component="h2" aria-live="polite" sx={{ fontWeight: 600, flexGrow: 1 }}>
          {controller.view?.title}
        </Typography>
        <ToggleButtonGroup exclusive size="small" aria-label="Period" value={options.span} onChange={(_, span: CalendarSpan | null) => span && show(span)} sx={{ "& .MuiToggleButton-root": { py: 0.5, textTransform: "none" } }}>
          <ToggleButton value="day">Day</ToggleButton>
          <ToggleButton value="week">{phone ? "3 days" : "Week"}</ToggleButton>
          <ToggleButton value="month">Month</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {query.isError && (
        <Alert severity="error" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => query.refetch()}>Retry</Button>}>
          Could not load tasks: {query.error.message}
        </Alert>
      )}
      <Box sx={{ height: 4 }}>{query.isFetching && <LinearProgress aria-label="Loading tasks" />}</Box>
      <Box sx={{ height: { xs: "calc(100dvh - 260px)", sm: "calc(100dvh - 240px)" }, minHeight: 420 }}>
        <FullCalendar
          // Turning a phone, or resizing the window, swaps the week and the three days.
          key={phone ? "phone" : "wide"}
          controller={controller}
          plugins={plugins}
          headerToolbar={false}
          initialView={viewName(options.span, phone)}
          initialDate={range?.start}
          views={{ timeGridThreeDays: { type: "timeGrid", duration: { days: 3 } } }}
          height="100%"
          locale="en-gb"
          firstDay={1}
          timeZone={timeZone}
          nowIndicator
          scrollTime="07:00"
          dayMaxEvents
          eventDisplay="block"
          slotEventOverlap={false}
          eventMinHeight={20}
          eventInteractive
          eventTimeFormat={HOURS}
          slotHeaderFormat={HOURS}
          displayEventEnd={false}
          scopeClass="praxis-calendar"
          eventClass={(info) => ((info.event.extendedProps as CalendarEvent["extendedProps"]).projected ? "praxis-projected" : "")}
          eventContent={(info) => <Block info={info} />}
          events={events}
          eventClick={(info) => {
            info.jsEvent.preventDefault();
            openTask((info.event.extendedProps as CalendarEvent["extendedProps"]).task.id);
          }}
          navLinks
          navLinkDayClick={(day) => {
            controller.gotoDate(day);
            show("day");
          }}
          datesSet={({ startStr, start, end }) => {
            const next = { start: startStr.slice(0, 10), days: Math.round((end.getTime() - start.getTime()) / 86_400_000) };
            setRange((current) => (current?.start === next.start && current.days === next.days ? current : next));
          }}
        />
      </Box>
    </section>
  );
}
