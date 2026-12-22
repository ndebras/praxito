import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Snackbar,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api, unwrap, type Project } from "../api/client";
import { FavoriteItem } from "../favorites/FavoriteItem";
import { ArchivedSections } from "../sections/ArchivedSections";
import { SaveTemplateDialog } from "../templates/SaveTemplateDialog";
import { ProjectDialog } from "./ProjectDialog";

/** Edit, save as template, archive or delete the open project. */
export function ProjectMenu({ project }: { project: Project }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [sections, setSections] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const path = { params: { path: { project_id: project.id } } };

  const leave = async () => {
    await client.invalidateQueries({ queryKey: ["projects"] });
    void client.invalidateQueries({ queryKey: ["tasks"] });
    navigate("/inbox");
  };
  const archive = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/projects/{project_id}/archive", path)),
    onSuccess: leave,
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE("/api/v1/projects/{project_id}", path)),
    onSuccess: leave,
  });
  const close = () => setAnchor(null);

  return (
    <>
      <IconButton aria-label="Project actions" onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreHorizIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        <MenuItem onClick={() => (close(), setEditing(true))}>Edit project</MenuItem>
        <FavoriteItem kind="project" item={project} onClose={close} />
        <MenuItem onClick={() => (close(), setSaving(true))}>Save as template</MenuItem>
        <MenuItem onClick={() => (close(), setSections(true))}>Archived sections</MenuItem>
        <MenuItem onClick={() => (close(), archive.mutate())}>Archive</MenuItem>
        <MenuItem onClick={() => (close(), setConfirming(true))} sx={{ color: "error.main" }}>
          Delete project
        </MenuItem>
      </Menu>
      {archive.isError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => archive.reset()}>
          Not archived: {archive.error.message}
        </Alert>
      )}
      <ProjectDialog open={editing} project={project} onClose={() => setEditing(false)} />
      <ArchivedSections projectId={project.id} open={sections} onClose={() => setSections(false)} />
      <SaveTemplateDialog open={saving} project={project} onClose={() => setSaving(false)} onSaved={(t) => setSaved(t.name)} />
      <Snackbar open={saved !== null} autoHideDuration={5000} onClose={() => setSaved(null)} message={`Template “${saved}” saved`} />
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Delete “{project.name}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The project, its sub-projects and all their tasks are deleted for good. To keep them out of sight instead, archive the project.
          </DialogContentText>
          {remove.isError && <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
