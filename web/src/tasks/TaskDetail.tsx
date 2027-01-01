import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import {
  Alert,
  Autocomplete,
  createFilterOptions,
  Box,
  Button,
  CircularProgress,
  Drawer,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import ReplayIcon from "@mui/icons-material/Replay";
import { useTheme } from "@mui/material/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useSearchParams } from "react-router";
import { api, unwrap, type Task } from "../api/client";
import { projectTree, useProjects } from "../app/projects";
import { useSections } from "../sections/sections";
import { useMe } from "../app/session";
import { isoToday, priorityColor, plainTitle } from "./format";
import type { Span } from "./Highlighted";
import { repeatChoices, repeatPhrases } from "./repeat";
import { Comments } from "../comments/Comments";
import { NeedsNetwork } from "../offline/OfflineNotice";
import { Reminders } from "../reminders/Reminders";
import { ticked } from "../markdown/doc";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { useLinkTitles } from "./linkTitles";
import { PickerField } from "./PickerField";
import { useTaskActions } from "./TaskActions";
import { TickedBar } from "./TickedBar";
import { TitleField } from "./TitleField";
import { asTyped, readTitle, type TitleChange as TaskPatch } from "./titleWords";
import { withDescendants } from "./projection";
import { fetchProjectTasks, refreshTasksAndLabels, taskKeys, taskTree } from "./useTasks";

const fetchTask = (id: string) => unwrap(api.GET("/api/v1/tasks/{task_id}", { params: { path: { task_id: id } } }));
const filterLabels = createFilterOptions<string>();
const fetchLabels = () => unwrap(api.GET("/api/v1/labels"));

/** The task shown in the side panel is in the URL (?task=<id>), so it survives a reload. */
export function useOpenTask(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const open = (id: string | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (id) next.set("task", id);
      else next.delete("task");
      return next;
    });
  return [params.get("task"), open];
}

/** The short reference of the task (T-42); a click copies it. */
function CopyRef({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Button size="small" color="inherit" onClick={() => void copy()} title="Copy the reference" sx={{ ml: 0.5, minWidth: 0, typography: "caption", color: "text.secondary" }}>
      {copied ? "Copied" : value}
    </Button>
  );
}

/** A text field saved when it loses focus, if it changed. */
function BlurField({
  value,
  onSave,
  ...props
}: { value: string; onSave: (value: string) => void } & Omit<ComponentProps<typeof TextField>, "value" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  const [focused, setFocused] = useState(false);
  if (seen !== value) {
    // The task changed on the server (or another field saved it): show the new value, unless
    // another one is being typed.
    setSeen(value);
    if (!focused || draft === seen) setDraft(value);
  }
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  const links = useLinkTitles((change) => {
    const text = change(latest.current);
    if (text === latest.current) return;
    setDraft(text);
    // Left before the title came: it was saved with the address alone.
    if (document.activeElement !== input.current) onSave(text);
  });
  return (
    <TextField
      {...props}
      inputRef={input}
      onPaste={links.onPaste}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        if (draft !== value) onSave(draft);
      }}
    />
  );
}

/** How the task repeats: a choice, or a few words in English or French (PLA-02). */
function RecurrenceField({ task, onSave }: { task: Task; onSave: (patch: TaskPatch) => void }) {
  const today = isoToday(useMe().data?.timezone ?? "Europe/Brussels");
  const value = task.recurrence_text ?? task.recurrence_rule ?? "";
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  const [error, setError] = useState<string | null>(null);
  // Choosing or Enter saves, then the field loses the focus: once is enough.
  const sent = useRef(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  useEffect(() => {
    sent.current = value;
  }, [value]);
  const save = async (text: string) => {
    if (text.trim() === sent.current) return;
    sent.current = text.trim();
    setError(null);
    if (!text.trim()) return onSave({ recurrence_rule: null });
    try {
      for (const phrase of repeatPhrases(text)) {
        const parsed = await unwrap(api.POST("/api/v1/quick-add/parse", { body: { text: phrase, parse_dates: true } }));
        // Words left over mean that it was read as something else.
        if (!parsed.recurrence_rule || parsed.content.trim() || parsed.reminders.length > 0) continue;
        return onSave({
          recurrence_text: parsed.recurrence_text,
          recurrence_rule: parsed.recurrence_rule,
          recurrence_from_completion: parsed.recurrence_from_completion,
          recurrence_until: parsed.recurrence_until,
          due_date: task.due_date ?? parsed.due_date,
        });
      }
      setError("Not understood. Try “3 days”, “2 semaines”, “monday, thursday” or “1er du mois”.");
    } catch (e) {
      sent.current = value;
      setError((e as Error).message);
    }
  };
  return (
    <Autocomplete
      freeSolo
      size="small"
      options={repeatChoices(task.due_date ?? today, draft === value ? "" : draft)}
      // The saved value would hide every other choice.
      filterOptions={draft === value ? (options) => options : undefined}
      value={value}
      inputValue={draft}
      onInputChange={(_, text, reason) => reason !== "reset" && setDraft(text)}
      onChange={(event, text, reason) => {
        setDraft(text ?? "");
        // Emptying the field to type something else does not stop the repetition yet.
        if (reason !== "clear" || event.type === "click") void save(text ?? "");
      }}
      onBlur={() => void save(draft)}
      renderInput={(params) => (
        <TextField
          {...params}
          label="Repeat"
          placeholder="Does not repeat"
          error={error !== null}
          helperText={error ?? "Choose, or type how often: 3 days, 2 semaines, monday, 1er du mois. Empty to stop."}
        />
      )}
    />
  );
}

/** Puts the task in one of its project's sections, or outside any section. */
function SectionField({ task, onSave }: { task: Task; onSave: (patch: TaskPatch) => void }) {
  const sections = useSections(task.project_id);
  if (!sections.data?.length) return null;
  return (
    <TextField
      select
      label="Section"
      size="small"
      value={sections.data.some((s) => s.id === task.section_id) ? task.section_id : ""}
      onChange={(e) => onSave({ section_id: e.target.value || null })}
    >
      <MenuItem value="">No section</MenuItem>
      {sections.data.map((s) => (
        <MenuItem key={s.id} value={s.id}>
          {s.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Makes the task a sub-task of another task of its project, or a top-level task. */
function ParentField({ task, onError }: { task: Task; onError: (message: string) => void }) {
  const client = useQueryClient();
  const tasks = useQuery({
    queryKey: taskKeys.project(task.project_id),
    queryFn: () => fetchProjectTasks(task.project_id),
  });
  const move = useMutation({
    mutationFn: (parentId: string | null) =>
      unwrap(
        api.POST("/api/v1/tasks/{task_id}/move", {
          params: { path: { task_id: task.id } },
          // At the end of its new siblings.
          body: { parent_id: parentId, index: 1_000_000, project_id: task.project_id },
        }),
      ),
    onSuccess: (saved) => {
      client.setQueryData(taskKeys.detail(task.id), saved);
      void client.invalidateQueries({ queryKey: taskKeys.all });
    },
    onError: (e) => onError(e.message),
  });
  const tree = taskTree(tasks.data ?? []);
  const own = withDescendants(tree, task.id);
  const options = tree.filter((t) => !own.has(t.id));
  return (
    <TextField
      select
      label="Parent task"
      size="small"
      value={tasks.isSuccess ? (task.parent_id ?? "") : ""}
      disabled={!tasks.isSuccess || move.isPending}
      onChange={(e) => move.mutate(e.target.value || null)}
    >
      <MenuItem value="">None (top level)</MenuItem>
      {options.map((t) => (
        <MenuItem key={t.id} value={t.id} sx={{ pl: 2 + t.depth * 2 }}>
          {plainTitle(t.content)}
        </MenuItem>
      ))}
    </TextField>
  );
}

const RECURRENCE_FIELDS = ["recurrence_text", "recurrence_rule", "recurrence_from_completion", "recurrence_until"] as const;

/** The task's values of the fields a patch changes, to undo it. */
export function previousValues(task: Task, patch: TaskPatch): TaskPatch {
  const keys = new Set(Object.keys(patch));
  if (keys.has("recurrence_rule") || keys.has("recurrence_text") || keys.has("due_date")) {
    for (const key of RECURRENCE_FIELDS) keys.add(key);
    keys.add("due_date");
    keys.add("due_time");
  }
  if (keys.has("project_id")) keys.add("section_id");
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = task[key as keyof Task];
  return previous as TaskPatch;
}

/** Adds reminders, in minutes before the task's time, that it does not have yet; returns their ids. */
async function addReminders(taskId: string, minutes: number[]): Promise<string[]> {
  if (minutes.length === 0) return [];
  const path = { task_id: taskId };
  const existing = await unwrap(api.GET("/api/v1/tasks/{task_id}/reminders", { params: { path } }));
  const added = [];
  for (const minutes_before of minutes) {
    if (existing.some((r) => r.minutes_before === minutes_before)) continue;
    added.push((await unwrap(api.POST("/api/v1/tasks/{task_id}/reminders", { params: { path }, body: { minutes_before } }))).id);
  }
  return added;
}

function DetailForm({ task, onClose }: { task: Task; onClose: () => void }) {
  const client = useQueryClient();
  const { remove, offerUndo, complete, reopen, completeAndReset } = useTaskActions();
  const [resetting, setResetting] = useState(false);
  const reset = async () => {
    setResetting(true);
    await completeAndReset(task);
    setResetting(false);
  };
  const boxes = useMemo(() => ticked(task.description), [task.description]);
  const [moveError, setMoveError] = useState<string | null>(null);
  const projects = useProjects();
  const labels = useQuery({ queryKey: ["labels"], queryFn: fetchLabels });
  const update = useMutation({
    // The patch may take a request to work out; the panel can be closed meanwhile.
    mutationFn: async ({ before, patch }: { before: Task; patch: TaskPatch | (() => Promise<{ change: TaskPatch; reminders: number[] }>) }) => {
      const send = (body: TaskPatch) => unwrap(api.PATCH("/api/v1/tasks/{task_id}", { params: { path: { task_id: before.id } }, body: body as never }));
      const { change, reminders } = typeof patch === "function" ? await patch() : { change: patch, reminders: [] };
      const saved = await send(change);
      const added = await addReminders(before.id, reminders);
      return {
        saved,
        undo: async () => {
          for (const id of added) await unwrap(api.DELETE("/api/v1/reminders/{reminder_id}", { params: { path: { reminder_id: id } } }));
          return send(previousValues(before, change));
        },
      };
    },
    onSuccess: ({ saved, undo }) => {
      client.setQueryData(taskKeys.detail(saved.id), saved);
      void refreshTasksAndLabels(client);
      offerUndo("Task updated", undo);
    },
  });
  // A field saves when it loses the focus, as when the button that completes the task is pressed.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const send = (patch: Parameters<typeof update.mutate>[0]["patch"]) => {
    const sent = update.mutateAsync({ before: task, patch });
    saving.current = sent.then(
      () => true,
      () => false,
    );
    return sent;
  };
  const save = (patch: TaskPatch) => void send(patch).catch(() => undefined); // shown below the title bar
  const [finishing, setFinishing] = useState(false);
  const finish = async () => {
    setFinishing(true);
    if (await saving.current) {
      const latest = client.getQueryData<Task>(taskKeys.detail(task.id)) ?? task;
      if (latest.is_completed) await reopen(latest);
      else if (await complete(latest)) onClose();
    }
    setFinishing(false);
  };
  const saveTitle = async (title: string, kept: Span[]) => {
    // Unread (no answer), the title is saved as it is typed.
    const patch = () => readTitle(task, title, kept).catch(() => asTyped(title));
    return (await send(patch)).saved;
  };
  const tree = projectTree(projects.data ?? []);
  const inbox = projects.data?.find((p) => p.is_inbox);

  return (
    <Stack spacing={2.5} sx={{ p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "center" }}>
        <Typography variant="h6" component="h2">
          Task
        </Typography>
        <CopyRef value={task.ref} />
        <Box sx={{ flexGrow: 1 }} />
        {update.isPending && <CircularProgress size={18} aria-label="Saving" sx={{ mr: 1 }} />}
        <Button
          size="small"
          variant="outlined"
          color={task.is_completed ? "inherit" : "success"}
          startIcon={task.is_completed ? <ReplayIcon /> : <CheckCircleOutlineIcon />}
          disabled={finishing}
          onClick={() => void finish()}
          sx={{ mr: 1 }}
        >
          {task.is_completed ? "Reopen" : "Complete"}
        </Button>
        <IconButton aria-label="Delete task" onClick={() => remove(task, onClose)}>
          <DeleteOutlineIcon />
        </IconButton>
        <IconButton aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Stack>
      {update.isError && (
        <Alert severity="error" onClose={() => update.reset()}>
          Not saved: {update.error.message}
        </Alert>
      )}
      <TitleField task={task} onSave={saveTitle} />
      {boxes && <TickedBar wide {...boxes} />}
      <MarkdownEditor label="Description" value={task.description} onSave={(description) => save({ description })} />
      <Stack direction="row" spacing={1.5}>
        <PickerField
          label="Date"
          type="date"
          value={task.due_date ?? ""}
          onSave={(date) => save(date ? { due_date: date } : { due_date: null, due_time: null, recurrence_rule: null })}
        />
        <PickerField label="Time" type="time" disabled={!task.due_date} value={task.due_time?.slice(0, 5) ?? ""} onSave={(time) => save({ due_time: time || null })} />
      </Stack>
      <RecurrenceField task={task} onSave={save} />
      {task.recurrence_rule && !task.is_completed && !!task.subtasks?.total && (
        <Button size="small" variant="outlined" disabled={resetting} onClick={() => void reset()} title="Moves the task to its next date and reopens its done sub-tasks">
          Complete and reset sub-tasks
        </Button>
      )}
      <Stack direction="row" spacing={1.5}>
        <PickerField label="Deadline" type="date" value={task.deadline_date ?? ""} onSave={(date) => save({ deadline_date: date || null })} helperText="When it must be done" />
        <BlurField
          label="Duration (min)"
          type="number"
          size="small"
          sx={{ flex: 1 }}
          value={task.duration_minutes ? String(task.duration_minutes) : ""}
          onSave={(minutes) => {
            const value = Math.round(Number(minutes));
            save({ duration_minutes: minutes.trim() && value > 0 ? value : null });
          }}
          slotProps={{ htmlInput: { min: 1, step: 5 }, inputLabel: { shrink: true } }}
          helperText="For time blocking"
        />
      </Stack>
      <TextField
        select
        label="Priority"
        size="small"
        value={task.priority}
        onChange={(e) => save({ priority: Number(e.target.value) })}
      >
        {[1, 2, 3, 4].map((p) => (
          <MenuItem key={p} value={p} sx={{ color: priorityColor(p) }}>
            P{p}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        label="Project"
        size="small"
        value={projects.data ? task.project_id : ""}
        onChange={(e) => save({ project_id: e.target.value })}
      >
        {inbox && <MenuItem value={inbox.id}>Inbox</MenuItem>}
        {tree.map((p) => (
          <MenuItem key={p.id} value={p.id} sx={{ pl: 2 + p.depth * 2 }}>
            {p.name}
          </MenuItem>
        ))}
      </TextField>
      <SectionField task={task} onSave={save} />
      <ParentField task={task} onError={(message) => setMoveError(message)} />
      {moveError && (
        <Alert severity="error" onClose={() => setMoveError(null)}>
          Not moved: {moveError}
        </Alert>
      )}
      <Autocomplete
          multiple
          freeSolo
          size="small"
          options={(labels.data ?? []).map((l) => l.name)}
          filterOptions={(names, { inputValue }) => filterLabels(names, { inputValue: inputValue.trim().replace(/^@/, ""), getOptionLabel: String })}
          value={task.labels}
          onChange={(_, names) => save({ labels: names.map((n) => n.trim().replace(/^@/, "")).filter(Boolean) })}
        renderInput={(params) => <TextField {...params} label="Labels" placeholder="Add a label" />}
      />
      <NeedsNetwork what="Reminders need">
        <Reminders task={task} />
      </NeedsNetwork>
      <Comments on={{ taskId: task.id }} />
    </Stack>
  );
}

/** Side panel to view and edit one task (VUE-08); full screen on phones. */
export function TaskDetail() {
  const [taskId, setTaskId] = useOpenTask();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("sm"));
  const query = useQuery({
    queryKey: taskKeys.detail(taskId ?? ""),
    queryFn: () => fetchTask(taskId ?? ""),
    enabled: taskId !== null,
  });
  const close = () => setTaskId(null);
  return (
    <Drawer
      anchor="right"
      open={taskId !== null}
      onClose={close}
      // Above the app bar, which sits above the navigation drawer.
      sx={{ zIndex: (t) => t.zIndex.modal }}
      slotProps={{ paper: { sx: { width: wide ? 420 : "100%" }, role: "dialog", "aria-label": "Task details" } as object }}
    >
      {query.isPending && (
        <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
          <CircularProgress aria-label="Loading task" />
        </Box>
      )}
      {query.isError && (
        <Alert severity="error" sx={{ m: 2 }} onClose={close}>
          Could not open the task: {query.error.message}
        </Alert>
      )}
      {query.data && <DetailForm key={query.data.id} task={query.data} onClose={close} />}
    </Drawer>
  );
}
