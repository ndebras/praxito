import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap, type Project } from "../api/client";
import { TEMPLATES, useTemplates, type Template } from "./templates";

type Props = { project: Project; onClose: () => void; onSaved: (template: Template) => void };

const NEW = "";

function SaveTemplateForm({ project, onClose, onSaved }: Props) {
  const client = useQueryClient();
  const templates = useTemplates();
  const [chosen, setTarget] = useState<string | null>(null);
  const [name, setName] = useState(project.name);
  const [completed, setCompleted] = useState(false);
  // A project that has the name of a template was most likely made from it.
  const sameName = templates.data?.find((t) => t.name.toLowerCase() === project.name.toLowerCase());
  const target = chosen ?? sameName?.id ?? NEW;

  const save = useMutation({
    mutationFn: () => {
      const body = { project_id: project.id, include_completed: completed };
      return target === NEW
        ? unwrap(api.POST("/api/v1/templates", { body: { ...body, name: name.trim() } }))
        : unwrap(api.PUT("/api/v1/templates/{template_id}/content", { params: { path: { template_id: target } }, body }));
    },
    onSuccess: (template) => {
      void client.invalidateQueries({ queryKey: TEMPLATES });
      onSaved(template);
      onClose();
    },
  });
  const ready = !templates.isPending && (target !== NEW || name.trim() !== "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) save.mutate();
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle>Save as template</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Keeps the sections, tasks, sub-tasks, labels, dates, recurrences and reminders. Comments, files and sub-projects are left out.
        </DialogContentText>
        <Stack spacing={2}>
          {(templates.data ?? []).length > 0 && (
            <TextField select label="Save to" value={target} onChange={(e) => setTarget(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value={NEW}>New template</MenuItem>
              {templates.data?.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  Replace “{t.name}”
                </MenuItem>
              ))}
            </TextField>
          )}
          {target === NEW && (
            <TextField label="Template name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          )}
          <FormControlLabel
            control={<Checkbox checked={completed} onChange={(e) => setCompleted(e.target.checked)} />}
            label="Include completed tasks, as tasks to do"
          />
          {templates.isError && <Alert severity="error">{templates.error.message}</Alert>}
          {save.isError && <Alert severity="error">{save.error.message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={!ready || save.isPending}>
          {target === NEW ? "Save" : "Replace"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Saves a project as a new template, or over an existing one (ORG-09). */
export function SaveTemplateDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <Dialog open={open} onClose={props.onClose} fullWidth maxWidth="xs">
      {open && <SaveTemplateForm {...props} />}
    </Dialog>
  );
}
