import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, Menu, MenuItem } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api, unwrap } from "../api/client";
import { FavoriteItem } from "../favorites/FavoriteItem";
import { taskKeys } from "../tasks/useTasks";
import { moveViewOptions } from "../views/viewOptions";
import { filterKeys, usesLabel, useSavedFilters, type Label } from "./filters";
import { LabelDialog } from "./LabelDialog";

/** Rename, recolor or delete the open label. */
export function LabelMenu({ label }: { label: Label }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const filters = useSavedFilters();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const broken = (filters.data ?? []).filter((f) => usesLabel(f.query, label.name)).map((f) => `“${f.name}”`);
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE("/api/v1/labels/{label_id}", { params: { path: { label_id: label.id } } })),
    onSuccess: () => {
      navigate("/today");
      for (const queryKey of [filterKeys.labels, taskKeys.all]) void client.invalidateQueries({ queryKey });
    },
  });
  const close = () => setAnchor(null);
  const onSaved = (saved: Label) => {
    if (saved.name === label.name) return;
    moveViewOptions(`label:${label.name}`, `label:${saved.name}`);
    navigate(`/labels/${encodeURIComponent(saved.name)}`, { replace: true });
  };
  return (
    <>
      <IconButton aria-label="Label actions" onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreHorizIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        <MenuItem onClick={() => (close(), setEditing(true))}>Edit label</MenuItem>
        <FavoriteItem kind="label" item={label} onClose={close} />
        <MenuItem onClick={() => (close(), setConfirming(true))} sx={{ color: "error.main" }}>
          Delete label
        </MenuItem>
      </Menu>
      <LabelDialog open={editing} label={label} onClose={() => setEditing(false)} onSaved={onSaved} />
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Delete “@{label.name}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>Its tasks are kept, without this label.</DialogContentText>
          {broken.length > 0 && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              Saved filters that use it will stop working: {broken.join(", ")}.
            </Alert>
          )}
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
