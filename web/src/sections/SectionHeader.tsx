import AddIcon from "@mui/icons-material/Add";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Section } from "../api/client";
import { useLabelSuggestions } from "../tasks/LabelSuggestions";
import { useTaskActions } from "../tasks/TaskActions";
import { useLinkTitles } from "../tasks/linkTitles";
import { useSectionChange } from "./sections";

/** A one-line field opened by a button: Enter submits, Escape closes. */
export function InlineAdd({
  label,
  placeholder,
  onSubmit,
  initial = "",
  startOpen = false,
  suggestLabels = false,
  onClose,
}: {
  label: string;
  placeholder: string;
  onSubmit: (text: string) => Promise<unknown>;
  initial?: string;
  startOpen?: boolean;
  /** For a task, whose text is a quick add sentence. */
  suggestLabels?: boolean;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  // The text as it is now, for what waits for the title of a pasted link.
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const links = useLinkTitles((change) => {
    latest.current = change(latest.current);
    setText(latest.current);
  });
  const suggestions = useLabelSuggestions(suggestLabels);
  const close = () => {
    setOpen(false);
    setText(initial);
    setError(null);
    onClose?.();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return close();
    if (sending.current) return;
    sending.current = true;
    try {
      await links.settled();
      if (!latest.current.trim()) return; // closed meanwhile
      await onSubmit(latest.current.trim());
      setText("");
      setError(null);
      if (initial) close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      sending.current = false;
    }
  };
  if (!open) {
    return (
      <Button size="small" startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={{ color: "text.secondary", mt: 0.5 }}>
        {label}
      </Button>
    );
  }
  return (
    <Box component="form" onSubmit={submit} sx={{ my: 1 }}>
      <TextField
        autoFocus
        fullWidth
        size="small"
        label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          suggestions.track(e);
        }}
        onPaste={links.onPaste}
        onKeyDown={(e) => {
          if (!suggestions.onKeyDown(e) && e.key === "Escape") close();
        }}
        onBlur={() => {
          suggestions.close();
          if (!text.trim()) close();
        }}
        slotProps={{ htmlInput: { onSelect: suggestions.track, ...suggestions.aria } }}
        error={error !== null}
        helperText={error ?? "Enter to save, Escape to cancel"}
      />
      {suggestions.list}
    </Box>
  );
}

/** What a section is for, shown under its name. */
function DescriptionDialog({ section, onClose }: { section: Section; onClose: () => void }) {
  const change = useSectionChange();
  const [text, setText] = useState(section.description);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    change.mutate({ kind: "describe", section, description: text.trim() }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="section-description-title">
      <form onSubmit={submit}>
        <DialogTitle id="section-description-title">Description of “{section.name}”</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth multiline minRows={2} maxRows={8} label="Description" value={text} onChange={(e) => setText(e.target.value)} sx={{ mt: 1 }} />
          {change.isError && <Alert severity="error" sx={{ mt: 2 }}>{change.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={change.isPending}>
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Name and description of a section, with its actions: rename, describe, move, archive, delete. */
export function SectionHeader({ section, index, count, column = false, onHide }: { section: Section; index: number; count: number; /** At the top of a board column. */ column?: boolean; onHide?: () => void }) {
  const change = useSectionChange();
  const { offerUndo } = useTaskActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const close = () => setAnchor(null);
  const act = (action: () => void) => () => {
    close();
    action();
  };

  const archive = async () => {
    try {
      await change.mutateAsync({ kind: "archive", section });
    } catch {
      return; // shown below
    }
    offerUndo("Section archived", () => change.mutateAsync({ kind: "unarchive", section }));
  };

  if (renaming) {
    return (
      <InlineAdd
        label="Section name"
        placeholder="Name"
        initial={section.name}
        startOpen
        onClose={() => setRenaming(false)}
        onSubmit={(name) => change.mutateAsync({ kind: "rename", section, name })}
      />
    );
  }
  return (
    <>
      <Stack direction="row" sx={{ alignItems: "center", ...(column ? { pl: 0.5 } : { borderBottom: 1, borderColor: "divider", mt: 3 }) }}>
        <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, flexGrow: 1 }}>
          {section.name}
        </Typography>
        <IconButton size="small" aria-label={`Actions for section ${section.name}`} onClick={(e) => setAnchor(e.currentTarget)}>
          <MoreHorizIcon fontSize="small" />
        </IconButton>
      </Stack>
      {section.description && (
        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", ...(column ? { pl: 0.5, pb: 1 } : { py: 0.5 }) }}>
          {section.description}
        </Typography>
      )}
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        <MenuItem onClick={act(() => setRenaming(true))}>Rename</MenuItem>
        <MenuItem onClick={act(() => setDescribing(true))}>{section.description ? "Edit description" : "Add description"}</MenuItem>
        <MenuItem disabled={index === 0} onClick={act(() => change.mutate({ kind: "move", section, index: index - 1 }))}>
          {column ? "Move left" : "Move up"}
        </MenuItem>
        <MenuItem disabled={index === count - 1} onClick={act(() => change.mutate({ kind: "move", section, index: index + 1 }))}>
          {column ? "Move right" : "Move down"}
        </MenuItem>
        {onHide && <MenuItem onClick={act(onHide)}>Hide column</MenuItem>}
        <MenuItem onClick={act(() => void archive())}>Archive</MenuItem>
        <MenuItem onClick={act(() => setConfirming(true))} sx={{ color: "error.main" }}>
          Delete section
        </MenuItem>
      </Menu>
      {change.isError && (
        <Alert severity="error" sx={{ my: 1 }} onClose={() => change.reset()}>
          {change.error.message}
        </Alert>
      )}
      {describing && <DescriptionDialog section={section} onClose={() => setDescribing(false)} />}
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Delete “{section.name}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>Its tasks go to the trash, where you can restore them for 30 days.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setConfirming(false);
              change.mutate({ kind: "delete", section });
            }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
