import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { Alert, Box, Button, IconButton, List, ListItem, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { useSections } from "../sections/sections";
import { dayLabel, isoToday } from "../tasks/format";
import { pasteLines } from "../tasks/pasteLines";
import { useTaskActions } from "../tasks/TaskActions";
import { queue, useWaiting, type Queued } from "./queue";

type Lines = NonNullable<Queued["change"]["lines"]>;

const asText = (lines: Lines) => lines.map(({ text, indent }) => " ".repeat(indent) + text).join("\n");
/** One line stays as it is written; several are read as a paste, whose indent makes sub-tasks. */
const asLines = (text: string): Lines => (text.trim().includes("\n") ? pasteLines(text) : [{ text: text.trim(), indent: 0 }]);

function WaitingItem({ item, today }: { item: Queued; today: string }) {
  const { lines = [], changes = {}, today: day = today } = item.change;
  const text = asText(lines);
  const [draft, setDraft] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const { offerUndo } = useTaskActions();
  const project = useProjects().data?.find((p) => p.id === changes.project_id);
  const section = useSections(project?.id ?? "").data?.find((s) => s.id === changes.section_id);
  const place = project && !project.is_inbox ? [project.name, section?.name].filter(Boolean).join(" / ") : "Inbox";
  const save = async () => {
    if (!draft?.trim()) return;
    if (draft !== text && !(await queue.rewrite(item, asLines(draft)))) return setLate(true);
    setDraft(null);
  };
  const remove = async () => {
    if (!(await queue.takeBack(item))) return setLate(true);
    offerUndo("Removed from Waiting", () => queue.add({ change: { ...item.change, id: crypto.randomUUID() } }));
  };
  return (
    <ListItem divider disableGutters sx={{ display: "block" }}>
      {draft === null ? (
        <Stack direction="row" sx={{ alignItems: "flex-start" }}>
          <Typography sx={{ flexGrow: 1, minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</Typography>
          <IconButton size="small" aria-label={`Edit ${lines[0]?.text}`} onClick={() => setDraft(text)}>
            <EditOutlinedIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" aria-label={`Delete ${lines[0]?.text}`} onClick={() => void remove()}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Stack>
      ) : (
        <Stack component="form" spacing={1} sx={{ my: 1 }} onSubmit={(e) => (e.preventDefault(), void save())}>
          <TextField
            autoFocus
            fullWidth
            multiline
            size="small"
            label="Task"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              if (e.key !== "Enter" || e.shiftKey || lines.length > 1) return;
              e.preventDefault();
              void save();
            }}
          />
          <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
            <Button size="small" color="inherit" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="small" type="submit" variant="outlined" disabled={!draft.trim()}>
              Save
            </Button>
          </Stack>
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary">
        Written {dayLabel(day, today)}, in {place}
      </Typography>
      {item.reason !== undefined && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          Not added: {item.reason}. Correct it to try again.
        </Alert>
      )}
      {late && (
        <Alert severity="info" sx={{ mt: 1 }}>
          It is being sent: try again in a moment.
        </Alert>
      )}
    </ListItem>
  );
}

/** The tasks written without the network, as they were typed, until the server can read them (SAI-01). */
export function WaitingPage() {
  const waiting = useWaiting();
  const today = isoToday(useMe().data?.timezone ?? "Europe/Brussels");
  return (
    <Box sx={{ maxWidth: 800 }}>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600, mb: 1 }}>
        Waiting
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {waiting.length > 0
          ? "Written without the network. They become tasks once it is back: “tomorrow” is the day after they were written."
          : "Nothing is waiting: every task is in its list."}
      </Typography>
      <List disablePadding aria-label="Waiting tasks">
        {waiting.map((item) => (
          <WaitingItem key={item.seq} item={item} today={today} />
        ))}
      </List>
    </Box>
  );
}
