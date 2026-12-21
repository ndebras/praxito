import CircleIcon from "@mui/icons-material/Circle";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap, type Project } from "../api/client";
import { projectTree, useProjects } from "../app/projects";
import { PROJECT_COLORS } from "./colors";

type Props = {
  open: boolean;
  onClose: () => void;
  /** The project to edit; a new project when missing. */
  project?: Project;
  onSaved?: (project: Project) => void;
};

/** Sub-projects go 3 levels deep: a parent must be at depth 0 or 1. */
const MAX_PARENT_DEPTH = 1;

function ProjectForm({ project, onClose, onSaved }: Omit<Props, "open">) {
  const client = useQueryClient();
  const projects = useProjects();
  const [name, setName] = useState(project?.name ?? "");
  const [color, setColor] = useState(project?.color ?? "grey");
  const [parentId, setParentId] = useState(project?.parent_id ?? "");
  // A project cannot move under itself or one of its sub-projects.
  const tree = projectTree(projects.data ?? []);
  const excluded = new Set<string>();
  if (project) {
    excluded.add(project.id);
    for (const p of tree) if (p.parent_id && excluded.has(p.parent_id)) excluded.add(p.id);
  }
  const parents = tree.filter((p) => p.depth <= MAX_PARENT_DEPTH && !excluded.has(p.id));

  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), color, parent_id: parentId || null };
      return project
        ? unwrap(api.PATCH("/api/v1/projects/{project_id}", { params: { path: { project_id: project.id } }, body }))
        : unwrap(api.POST("/api/v1/projects", { body }));
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: ["projects"] });
      onSaved?.(saved);
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle>{project ? "Edit project" : "Add project"}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField autoFocus label="Name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField select label="Color" value={color} onChange={(e) => setColor(e.target.value)}>
            {Object.entries(PROJECT_COLORS).map(([key, hex]) => (
              <MenuItem key={key} value={key}>
                <CircleIcon fontSize="small" sx={{ color: hex, mr: 1 }} />
                {key[0].toUpperCase() + key.slice(1)}
              </MenuItem>
            ))}
            {!(color in PROJECT_COLORS) && <MenuItem value={color}>{color}</MenuItem>}
          </TextField>
          <TextField select label="Parent project" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <MenuItem value="">None</MenuItem>
            {parents.map((p) => (
              <MenuItem key={p.id} value={p.id} sx={{ pl: 2 + p.depth * 2 }}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
          {save.isError && <Alert severity="error">{save.error.message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>
          {project ? "Save" : "Add project"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Adds a project, or edits one: name, color and parent. */
export function ProjectDialog({ open, ...props }: Props) {
  return (
    <Dialog open={open} onClose={props.onClose} fullWidth maxWidth="xs">
      {open && <ProjectForm {...props} />}
    </Dialog>
  );
}
