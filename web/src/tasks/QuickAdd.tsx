import AddIcon from "@mui/icons-material/Add";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { api, unwrap, type QuickAddPreview as Preview, type Task } from "../api/client";
import { useProjects } from "../app/projects";
import { OfflineError } from "../offline/network";
import { isWaiting } from "../offline/queue";
import { beforeLabel } from "../reminders/moments";
import { dayLabel, isoToday, priorityColor, plainTitle } from "./format";
import { Highlighted, type Span } from "./Highlighted";
import { isTyping } from "./keys";
import { replaceUrl, useLinkTitles } from "./linkTitles";
import { useLabelSuggestions } from "./LabelSuggestions";
import { Markdown } from "./Markdown";
import { pasteLines, type PastedLine } from "./pasteLines";
import { sharedSentence } from "./share";
import { useDebounced } from "./useDebounced";
import { refreshTasksAndLabels } from "./useTasks";

const DEBOUNCE_MS = 200;

/** Where a new task goes when the sentence does not say: the open project, or today. */
export type QuickAddDefaults = { projectId?: string; projectName?: string; dueDate?: string };

function PreviewChips({ preview, today, defaults }: { preview: Preview; today: string; defaults: QuickAddDefaults }) {
  const chips: { key: string; label: string; color?: string }[] = [];
  const dueDate = preview.due_date ?? defaults.dueDate;
  if (dueDate) {
    const time = preview.due_time ? ` ${preview.due_time.slice(0, 5)}` : "";
    chips.push({ key: "date", label: `${dayLabel(dueDate, today)}${time}` });
  }
  if (preview.recurrence_text) chips.push({ key: "rec", label: `↻ ${preview.recurrence_text}` });
  if (preview.priority) chips.push({ key: "prio", label: `P${preview.priority}`, color: priorityColor(preview.priority) });
  chips.push({ key: "project", label: `# ${preview.project ?? defaults.projectName ?? "Inbox"}` });
  for (const label of preview.labels) {
    const isNew = preview.new_labels.includes(label);
    chips.push({ key: `label-${label}`, label: `@${label}${isNew ? " (new)" : ""}` });
  }
  if (preview.deadline_date) chips.push({ key: "deadline", label: `Deadline ${dayLabel(preview.deadline_date, today)}` });
  if (preview.duration_minutes) chips.push({ key: "duration", label: `${preview.duration_minutes} min` });
  for (const minutes of preview.reminders) chips.push({ key: `reminder-${minutes}`, label: `🔔 ${beforeLabel(minutes)}` });
  return (
    <Box aria-label="Preview" role="group" sx={{ mt: 1.5 }}>
      <Typography variant="body2" color="text.secondary">
        Title: <strong>{preview.content ? <Markdown text={preview.content} links={false} /> : "—"}</strong>
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1 }}>
        {chips.map((chip) => (
          <Chip key={chip.key} size="small" variant="outlined" label={chip.label} sx={chip.color ? { color: chip.color, borderColor: chip.color } : undefined} />
        ))}
      </Stack>
    </Box>
  );
}

export function QuickAdd({ timezone, compact, defaults = {} }: { timezone: string; compact: boolean; defaults?: QuickAddDefaults }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [ignored, setIgnored] = useState<Span[]>([]);
  const [parseDates, setParseDates] = useState(true);
  const [pasted, setPasted] = useState<PastedLine[] | null>(null);
  const [added, setAdded] = useState<Task | null>(null);
  const client = useQueryClient();
  const navigate = useNavigate();
  const projects = useProjects();
  const today = isoToday(timezone);
  const debounced = useDebounced(text.trim(), DEBOUNCE_MS);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "q" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target)) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Spans un-highlighted by the user, still inside the sentence as typed now.
  const kept = ignored.filter(([, end]) => end <= debounced.length);
  const preview = useQuery({
    queryKey: ["quick-add", debounced, parseDates, kept],
    queryFn: () => unwrap(api.POST("/api/v1/quick-add/parse", { body: { text: debounced, parse_dates: parseDates, ignored: kept } })),
    enabled: open && debounced !== "",
    placeholderData: (previous) => previous,
    staleTime: 60_000,
  });

  const refreshUnknownProject = (task?: Task) => {
    if (task && !projects.data?.some((p) => p.id === task.project_id)) void client.invalidateQueries({ queryKey: ["projects"] });
  };
  // Without the network, the sentence is kept as it is: see WaitingPage.
  const [waitingCount, setKept] = useState(0);
  const wait = (count: number) => {
    setKept(count);
    setPasted(null);
    reset();
  };
  const create = useMutation({
    mutationFn: (sentence: string) =>
      unwrap(
        api.POST("/api/v1/quick-add", {
          body: { text: sentence, parse_dates: parseDates, ignored: kept, project_id: defaults.projectId ?? null, due_date: defaults.dueDate ?? null },
        }),
      ),
    onSuccess: (task) => {
      if (isWaiting(task)) return wait(1);
      setAdded(task);
      refreshUnknownProject(task);
      reset();
      void refreshTasksAndLabels(client);
    },
  });
  const createMany = useMutation({
    mutationFn: (lines: PastedLine[]) =>
      unwrap(
        api.POST("/api/v1/quick-add/many", {
          body: { items: lines, project_id: defaults.projectId ?? null, due_date: defaults.dueDate ?? null },
        }),
      ),
    onSuccess: (tasks, lines) => {
      if (isWaiting(tasks)) return wait(lines.length);
      setAdded(tasks[0] ?? null);
      setAddedCount(tasks.length);
      refreshUnknownProject(tasks[0]);
      setPasted(null);
      reset();
      void refreshTasksAndLabels(client);
    },
  });
  const [addedCount, setAddedCount] = useState(1);
  const reset = () => {
    setText("");
    setIgnored([]);
    setParseDates(true);
    setOpen(false);
  };
  const toggle = ([start, end]: Span) =>
    setIgnored((spans) =>
      spans.some(([s, e]) => s === start && e === end) ? spans.filter(([s, e]) => s !== start || e !== end) : [...spans, [start, end]],
    );
  // The sentence as it is now, for what waits for the title of a pasted link.
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const links = useLinkTitles((change, url, link) => {
    const at = replaceUrl(latest.current, url, link)?.at;
    latest.current = change(latest.current);
    setText(latest.current);
    // The pieces kept in the title move with what is before them.
    const moved = link.length - url.length;
    if (at !== undefined) setIgnored((spans) => spans.map(([s, e]): Span => (s > at ? [s + moved, e + moved] : [s, e])));
  });
  // A page shared with /add (SAI-08) opens the dialog; the address is then left, so that a
  // reload or Back does not open it again.
  const location = useLocation();
  const readTitle = useRef(links.read);
  useEffect(() => {
    readTitle.current = links.read;
  });
  const [taken, setTaken] = useState<string | null>(null);
  if (location.pathname === "/add" && taken !== location.key) {
    setTaken(location.key);
    setText(sharedSentence(new URLSearchParams(location.search))?.text ?? "");
    setIgnored([]);
    setOpen(true);
  }
  useEffect(() => {
    if (location.pathname !== "/add") return;
    const untitled = sharedSentence(new URLSearchParams(location.search))?.untitled;
    if (untitled) readTitle.current(untitled);
    navigate("/inbox", { replace: true });
  }, [location, navigate]);
  const [waiting, setWaiting] = useState(false);
  const closed = useRef(false);
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const lines = pasteLines(event.clipboardData.getData("text"));
    if (lines.length < 2) return links.onPaste(event);
    event.preventDefault();
    setPasted(lines);
  };

  const suggestions = useLabelSuggestions();
  const input = useRef<HTMLInputElement>(null);
  const createProject = useMutation({
    mutationFn: (name: string) => unwrap(api.POST("/api/v1/projects", { body: { name } })),
    onSuccess: async () => {
      // Back to the sentence, so that Enter adds the task.
      input.current?.focus();
      await client.invalidateQueries({ queryKey: ["projects"] });
      await client.invalidateQueries({ queryKey: ["quick-add"] });
    },
  });

  const close = () => {
    closed.current = true;
    setOpen(false);
    setAddedCount(1);
    create.reset();
    createProject.reset();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || waiting) return;
    setWaiting(true);
    closed.current = false;
    void links.settled().then(() => {
      setWaiting(false);
      if (!closed.current && latest.current.trim()) create.mutate(latest.current.trim());
    });
  };

  const addedProject = added ? projects.data?.find((p) => p.id === added.project_id) : undefined;
  // A project made elsewhere is not in the list yet: no name rather than a wrong one.
  const addedWhere = addedProject ? ` to ${addedProject.is_inbox ? "Inbox" : addedProject.name}` : "";
  const show = () => {
    if (!added) return;
    const page = addedProject?.is_inbox ? "/inbox" : `/projects/${added.project_id}`;
    navigate(`${page}?task=${added.id}`);
    setAdded(null);
  };
  const untimed = debounced && preview.data ? preview.data.untimed_reminders : [];
  const unknown = debounced && preview.data ? preview.data.unknown_projects : [];

  return (
    <>
      {compact ? (
        <IconButton color="inherit" aria-label="Add task" onClick={() => setOpen(true)}>
          <AddIcon />
        </IconButton>
      ) : (
        <Tooltip title="Quick add (Q)" describeChild>
          <Button color="primary" variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={{ mr: 1 }}>
            Add task
          </Button>
        </Tooltip>
      )}
      <Dialog open={open} onClose={close} fullWidth maxWidth="sm" slotProps={{ paper: { component: "form", onSubmit: submit } }}>
        <DialogTitle>Add task</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            inputRef={input}
            fullWidth
            multiline
            maxRows={4}
            label="Task"
            placeholder="Pay the electricity bill every 1st p2 #Home @admin"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              suggestions.track(e);
              setAddedCount(1);
            }}
            onPaste={onPaste}
            onBlur={suggestions.close}
            onKeyDown={(e) => {
              if (suggestions.onKeyDown(e)) return;
              if (e.key === "Enter" && !e.shiftKey) submit(e);
            }}
            helperText="Dates, recurrences, p1–p4, #project, /section, @labels and !30min (a reminder) are understood, in English or French. Click a highlight to keep it in the title."
            slotProps={{ htmlInput: { onSelect: suggestions.track, ...suggestions.aria } }}
            sx={{ mt: 1 }}
          />
          {suggestions.list}
          {debounced && preview.data && debounced === text.trim() && (
            <Highlighted text={debounced} tokens={preview.data.tokens} ignored={kept} onToggle={toggle} />
          )}
          <FormControlLabel
            control={<Switch size="small" checked={parseDates} onChange={(e) => setParseDates(e.target.checked)} />}
            label="Recognise dates"
            sx={{ mt: 1 }}
          />
          {debounced && preview.data && <PreviewChips preview={preview.data} today={today} defaults={defaults} />}
          {unknown.map((name) => (
            <Alert
              key={name}
              severity="info"
              sx={{ mt: 1.5 }}
              action={
                <Button color="inherit" size="small" disabled={createProject.isPending} onClick={() => createProject.mutate(name)}>
                  Create project
                </Button>
              }
            >
              No project “{name}”: “#{name}” stays in the title.
            </Alert>
          ))}
          {untimed.length > 0 && (
            <Alert severity="info" sx={{ mt: 1.5 }}>
              A reminder needs a time, such as 15:00: “{untimed.join(" ")}” stays in the title.
            </Alert>
          )}
          {createProject.isError && (
            <Alert severity="error" sx={{ mt: 1.5 }}>
              {createProject.error.message}
            </Alert>
          )}
          {debounced && preview.error instanceof OfflineError && (
            <Alert severity="info" sx={{ mt: 1.5 }}>
              You are offline. Your sentence is kept in Waiting, and understood once the network is back.
            </Alert>
          )}
          {preview.isError && !(preview.error instanceof OfflineError) && (
            <Alert severity="warning" sx={{ mt: 1.5 }}>
              Preview unavailable: {preview.error.message}
            </Alert>
          )}
          {create.isError && (
            <Alert severity="error" sx={{ mt: 1.5 }}>
              {create.error.message}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={!text.trim() || waiting || create.isPending}>
            Add task
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={pasted !== null} onClose={() => setPasted(null)} fullWidth maxWidth="sm">
        <DialogTitle>Add {pasted?.length} tasks?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            One task per line; indented lines become sub-tasks.
          </Typography>
          <Box component="ul" aria-label="Pasted tasks" sx={{ m: 0, pl: 2 }}>
            {pasted?.map((line, i) => (
              <Box component="li" key={i} sx={{ ml: `${Math.min(line.indent, 12) * 6}px` }}>
                {line.text}
              </Box>
            ))}
          </Box>
          {createMany.isError && (
            <Alert severity="error" sx={{ mt: 1.5 }}>
              {createMany.error.message}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setText((current) => `${current}${pasted?.map((l) => l.text).join(" ") ?? ""}`);
              setPasted(null);
            }}
          >
            Paste as one task
          </Button>
          <Button variant="contained" disabled={createMany.isPending} onClick={() => pasted && createMany.mutate(pasted)}>
            Add {pasted?.length} tasks
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={added !== null}
        autoHideDuration={6000}
        onClose={(_, reason) => reason !== "clickaway" && setAdded(null)}
        message={addedCount > 1 ? `Added ${addedCount} tasks${addedWhere}` : `Added “${plainTitle(added?.content ?? "")}”${addedWhere}`}
        action={
          <Button color="primary" size="small" onClick={show}>
            Show
          </Button>
        }
      />
      <Snackbar
        open={waitingCount > 0}
        autoHideDuration={6000}
        onClose={(_, reason) => reason !== "clickaway" && setKept(0)}
        message={`${waitingCount === 1 ? "Kept" : `${waitingCount} tasks kept`} in Waiting until the network is back`}
        action={
          <Button
            color="primary"
            size="small"
            onClick={() => {
              setKept(0);
              navigate("/waiting");
            }}
          >
            Show
          </Button>
        }
      />
    </>
  );
}
