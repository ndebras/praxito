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
  List,
  ListItem,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { api, unwrap, type Project } from "../api/client";
import { useMe } from "../app/session";
import { isoToday } from "../tasks/format";
import { readTemplate, TEMPLATES, useTemplates, type Template } from "./templates";

type Step = { kind: "use" | "rename" | "delete"; template: Template } | null;

const path = (template: Template) => ({ params: { path: { template_id: template.id } } });

function useTemplateChange<T>(change: (value: T) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: TEMPLATES });
      onDone?.();
    },
  });
}

/** Name and start date of the new project. */
function UseForm({ template, onBack, onCreated }: { template: Template; onBack: () => void; onCreated: (project: Project) => void }) {
  const client = useQueryClient();
  const me = useMe();
  const [name, setName] = useState(template.name);
  const [start, setStart] = useState(() => isoToday(me.data?.timezone ?? "Europe/Brussels"));
  const create = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/templates/{template_id}/instantiate", { ...path(template), body: { name: name.trim(), start_date: start } })),
    onSuccess: async (project) => {
      for (const key of ["tasks", "labels", "sections"]) void client.invalidateQueries({ queryKey: [key] });
      await client.invalidateQueries({ queryKey: ["projects"] });
      onCreated(project);
    },
  });
  const ready = name.trim() !== "" && start !== "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) create.mutate();
  };
  return (
    <form onSubmit={submit}>
      <DialogTitle>New project from “{template.name}”</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField autoFocus label="Project name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          {template.has_dates && (
            <TextField
              type="date"
              label="Start date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              helperText="The earliest date of the template falls on this day, and the others follow."
              slotProps={{ inputLabel: { shrink: true } }}
            />
          )}
          {create.isError && <Alert severity="error">{create.error.message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onBack}>Back</Button>
        <Button type="submit" variant="contained" disabled={!ready || create.isPending}>
          Create project
        </Button>
      </DialogActions>
    </form>
  );
}

function RenameForm({ template, onBack }: { template: Template; onBack: () => void }) {
  const [name, setName] = useState(template.name);
  const rename = useTemplateChange((next: string) => unwrap(api.PATCH("/api/v1/templates/{template_id}", { ...path(template), body: { name: next } })), onBack);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) rename.mutate(name.trim());
  };
  return (
    <form onSubmit={submit}>
      <DialogTitle>Rename template</DialogTitle>
      <DialogContent>
        <TextField autoFocus fullWidth label="Template name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} sx={{ mt: 1 }} />
        {rename.isError && <Alert severity="error" sx={{ mt: 2 }}>{rename.error.message}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onBack}>Back</Button>
        <Button type="submit" variant="contained" disabled={!name.trim() || rename.isPending}>
          Save
        </Button>
      </DialogActions>
    </form>
  );
}

function DeleteConfirm({ template, onBack }: { template: Template; onBack: () => void }) {
  const remove = useTemplateChange(() => unwrap(api.DELETE("/api/v1/templates/{template_id}", path(template))), onBack);
  return (
    <>
      <DialogTitle>Delete “{template.name}”?</DialogTitle>
      <DialogContent>
        <DialogContentText>The template is deleted for good. The projects created from it stay.</DialogContentText>
        {remove.isError && <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onBack}>Back</Button>
        <Button color="error" variant="contained" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
          Delete
        </Button>
      </DialogActions>
    </>
  );
}

function TemplateList({ onStep, onClose }: { onStep: (step: Step) => void; onClose: () => void }) {
  const templates = useTemplates();
  const input = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; template: Template } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The template stays known while the menu closes: the browser reads the export link after the click.
  const closeMenu = () => setMenuOpen(false);
  const load = useTemplateChange(async (file: File) => unwrap(api.POST("/api/v1/templates/import", { body: await readTemplate(file) })));
  const go = (kind: "rename" | "delete") => menu && onStep({ kind, template: menu.template });
  return (
    <>
      <DialogTitle>Templates</DialogTitle>
      <DialogContent>
        {templates.isSuccess && templates.data.length === 0 && (
          <Typography color="text.secondary">No template yet. Open a project and choose “Save as template” in its menu, or import a file.</Typography>
        )}
        {templates.isError && <Alert severity="error">{templates.error.message}</Alert>}
        {load.isError && <Alert severity="error">Not imported: {load.error.message}</Alert>}
        <List aria-label="Templates">
          {(templates.data ?? []).map((t) => (
            <ListItem key={t.id} disableGutters sx={{ gap: 1 }}>
              <ListItemText
                primary={t.name}
                secondary={`${t.task_count} ${t.task_count === 1 ? "task" : "tasks"}`}
                slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
              />
              <Button size="small" aria-label={`Use ${t.name}`} onClick={() => onStep({ kind: "use", template: t })}>
                Use
              </Button>
              <IconButton aria-label={`Actions of ${t.name}`} onClick={(e) => (setMenu({ anchor: e.currentTarget, template: t }), setMenuOpen(true))}>
                <MoreHorizIcon />
              </IconButton>
            </ListItem>
          ))}
        </List>
        <Menu anchorEl={menu?.anchor} open={menuOpen} onClose={closeMenu}>
          <MenuItem component="a" href={`/api/v1/templates/${menu?.template.id}/export`} download onClick={closeMenu}>
            Export as a file
          </MenuItem>
          <MenuItem onClick={() => go("rename")}>Rename</MenuItem>
          <MenuItem onClick={() => go("delete")} sx={{ color: "error.main" }}>
            Delete template
          </MenuItem>
        </Menu>
      </DialogContent>
      <DialogActions>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Template file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // the same file can be chosen again
            if (file) load.mutate(file);
          }}
        />
        <Button disabled={load.isPending} onClick={() => input.current?.click()}>
          Import a file
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </>
  );
}

/** The project templates (ORG-09): use, rename, export, import and delete them. */
export function TemplatesDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (project: Project) => void }) {
  const [step, setStep] = useState<Step>(null);
  const back = () => setStep(null);
  const close = () => (back(), onClose());
  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
      {!step && <TemplateList onStep={setStep} onClose={close} />}
      {step?.kind === "use" && <UseForm template={step.template} onBack={back} onCreated={(project) => (close(), onCreated(project))} />}
      {step?.kind === "rename" && <RenameForm template={step.template} onBack={back} />}
      {step?.kind === "delete" && <DeleteConfirm template={step.template} onBack={back} />}
    </Dialog>
  );
}
