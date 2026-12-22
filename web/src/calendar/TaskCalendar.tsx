import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import EventIcon from "@mui/icons-material/EventOutlined";
import FlagIcon from "@mui/icons-material/FlagOutlined";
import RepeatIcon from "@mui/icons-material/Repeat";
import { Alert, Box, Button, IconButton, LinearProgress, Popover, Stack, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import FullCalendar, { useCalendarController, type EventApi, type EventDisplayInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import classicTheme from "@fullcalendar/react/themes/classic";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { useLabels } from "../filters/filters";
import { useOpenTask } from "../tasks/TaskDetail";
import { fetchCalendar, taskKeys, type CalendarSource } from "../tasks/useTasks";
import { filterTasks, type CalendarSpan, type ViewOptions } from "../views/viewOptions";
import { isoToday } from "../tasks/format";
import { fetchAppointments } from "./appointments";
import { DraftField } from "./DraftField";
import { plainText, toAppointmentEvents, toDraftEvent, toEvents, type Appointment, type CalendarEvent } from "./entries";
import { PlanningPanel } from "./PlanningPanel";
import { useDraft } from "./useDraft";
import { unplanned, usePlan, type Plan } from "./usePlan";
import "./calendar.css";

const plugins = [dayGridPlugin, timeGridPlugin, interactionPlugin, classicTheme];
const HOURS = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
const DAY = { weekday: "short", day: "numeric", month: "short" } as const;

function viewName(span: CalendarSpan, phone: boolean): string {
  if (span === "month") return "dayGridMonth";
  if (span === "day") return "timeGridDay";
  return phone ? "timeGridThreeDays" : "timeGridWeek";
}

const appointmentOf = (event: EventApi) => (event.extendedProps as { appointment?: Appointment }).appointment;
const isDraft = (event: EventApi) => "draft" in event.extendedProps;
/** Of a task; appointments and the task being added are told apart first. */
const propsOf = (event: EventApi) => event.extendedProps as CalendarEvent["extendedProps"];

/** Where a block is now, in the calendar's zone: its strings hold local times. */
function placeOf(event: EventApi): Plan {
  return { day: event.startStr.slice(0, 10), time: event.allDay ? null : event.startStr.slice(11, 16) };
}

const minutesOf = (event: EventApi) => (event.start && event.end ? Math.round((event.end.getTime() - event.start.getTime()) / 60_000) : 0);

/** The inside of a block: a bar in the task's color, its time and its title. */
function Block({ info }: { info: EventDisplayInfo }) {
  // A short block has room for one line only.
  const line = info.view.type.startsWith("dayGrid") || info.event.allDay || minutesOf(info.event) <= 45;
  if (appointmentOf(info.event)) {
    return (
      <span className={line ? "praxis-block praxis-block-line" : "praxis-block"} style={{ borderColor: "transparent" }}>
        <EventIcon titleAccess="Appointment" sx={{ fontSize: 12, mr: 0.5, verticalAlign: "middle" }} />
        {info.timeText && <span className="praxis-block-time">{info.timeText}</span>}
        {info.event.title}
      </span>
    );
  }
  const { task, projected, deadline, barColor } = propsOf(info.event);
  const text = line ? "" : plainText(task.description);
  return (
    <span className={line ? "praxis-block praxis-block-line" : "praxis-block"} style={{ borderColor: barColor }}>
      {deadline && <FlagIcon titleAccess="Deadline" sx={{ fontSize: 12, mr: 0.5, verticalAlign: "middle" }} />}
      {info.timeText && <span className="praxis-block-time">{info.timeText}</span>}
      <span className={task.is_completed ? "praxis-block-done" : undefined}>{info.event.title}</span>
      {projected && <RepeatIcon titleAccess="Later date of a recurring task" sx={{ fontSize: 12, ml: 0.5, verticalAlign: "middle" }} />}
      {text && <span className="praxis-block-text">{text}</span>}
    </span>
  );
}

/** Whether a drag ended inside an element. */
function endedIn(event: MouseEvent | TouchEvent, element: HTMLElement | null): boolean {
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  const box = element?.getBoundingClientRect();
  return Boolean(box && point) && point.clientX >= box!.left && point.clientX <= box!.right && point.clientY >= box!.top && point.clientY <= box!.bottom;
}

/**
 * Tasks on a calendar (VUE-02): a day, a week (three days on phones) or a month. The
 * next dates of recurring tasks show faded. A click opens the task; dragging a block
 * changes its day and time, stretching it changes its duration (VUE-03). A click on an
 * empty place adds a task there.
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

  const agenda = useQuery({
    queryKey: ["appointments", range],
    queryFn: () => fetchAppointments(range!.start, range!.days),
    enabled: range !== null && options.appointments,
    placeholderData: keepPreviousData,
    refetchInterval: 5 * 60_000,
  });
  const appointments = options.appointments ? toAppointmentEvents(agenda.data?.appointments ?? []) : [];
  const [details, setDetails] = useState<{ appointment: Appointment; when: string; anchor: HTMLElement } | null>(null);

  const plan = usePlan(timeZone);
  const today = isoToday(timeZone);
  const planning = options.planPanel ?? !phone;
  const panel = useRef<HTMLElement>(null);
  const draft = useDraft(source, options);
  const added = draft.create.variables;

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
        <ToggleButton value="planning" size="small" selected={planning} onChange={() => onChange({ planPanel: !planning })} sx={{ py: 0.5, textTransform: "none" }}>
          To plan
        </ToggleButton>
        {(agenda.data?.configured || !options.appointments) && (
          <ToggleButton value="appointments" size="small" selected={options.appointments} onChange={() => onChange({ appointments: !options.appointments })} sx={{ py: 0.5, textTransform: "none" }}>
            Appointments
          </ToggleButton>
        )}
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
      {options.appointments && (agenda.isError || Boolean(agenda.data?.failed.length)) && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {agenda.data?.failed.join(", ") || "Your agenda"} does not answer: appointments may be missing or out of date.
        </Alert>
      )}
      {plan.isError && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => plan.reset()}>
          Not changed: {plan.error.message}
        </Alert>
      )}
      {draft.create.isError && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => draft.create.reset()}>
          “{added?.text}” was not added: {draft.create.error.message}
        </Alert>
      )}
      <Box sx={{ height: 4 }}>{query.isFetching && <LinearProgress aria-label="Loading tasks" />}</Box>
      <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 1, height: { xs: "calc(100dvh - 260px)", sm: "calc(100dvh - 240px)" }, minHeight: planning ? { xs: 560, md: 420 } : 420 }}>
        <Box sx={{ flexGrow: 1, minWidth: 0, minHeight: 0 }}>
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
          eventClass={(info) => (appointmentOf(info.event) ? "praxis-appointment" : propsOf(info.event).deadline ? "praxis-deadline" : propsOf(info.event).projected ? "praxis-projected" : "")}
          eventContent={(info) =>
            draft.slot && isDraft(info.event) ? (
              <DraftField onSave={(text) => draft.create.mutateAsync({ slot: draft.slot!, text })} onCancel={() => draft.close(draft.slot!)} />
            ) : (
              <Block info={info} />
            )
          }
          events={[...events, ...appointments, ...(draft.slot ? [toDraftEvent(draft.slot)] : [])]}
          eventClick={(info) => {
            if (isDraft(info.event)) return;
            info.jsEvent.preventDefault();
            const appointment = appointmentOf(info.event);
            if (appointment) {
              setDetails({ appointment, when: info.event.formatRange(appointment.all_day ? DAY : { ...DAY, ...HOURS }), anchor: info.el });
              return;
            }
            openTask(propsOf(info.event).task.id);
          }}
          editable
          droppable
          snapDuration="00:15"
          longPressDelay={300}
          dateClick={({ dateStr, allDay }) => draft.open({ day: dateStr.slice(0, 10), time: allDay ? null : dateStr.slice(11, 16) })}
          eventDragStop={({ event, jsEvent }) => {
            const { task } = propsOf(event);
            if (endedIn(jsEvent, panel.current) && (task.due_time || !task.recurrence_rule)) plan.mutate({ task, plan: unplanned(task) });
          }}
          eventDrop={({ event }) => plan.mutate({ task: propsOf(event).task, plan: placeOf(event) })}
          eventResize={({ event }) => plan.mutate({ task: propsOf(event).task, plan: { ...placeOf(event), minutes: minutesOf(event) } })}
          eventReceive={({ event, revert }) => {
            // From the panel: the block comes back with the tasks of the calendar.
            const received = { task: propsOf(event).task, plan: placeOf(event) };
            revert();
            plan.mutate(received);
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
        {planning && <PlanningPanel ref={panel} source={source} projects={projects} today={today} onOpen={openTask} />}
      </Box>
      <Popover open={details !== null} anchorEl={details?.anchor} onClose={() => setDetails(null)} anchorOrigin={{ vertical: "bottom", horizontal: "left" }} slotProps={{ paper: { role: "dialog", "aria-label": "Appointment", sx: { p: 2, maxWidth: 320 } } }}>
        <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{details?.appointment.title}</Typography>
        <Typography variant="body2">{details?.when}</Typography>
        {details?.appointment.location && <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{details.appointment.location}</Typography>}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          From {details?.appointment.agenda}. Change it there.
        </Typography>
      </Popover>
    </section>
  );
}
