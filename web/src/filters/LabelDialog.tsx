import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import { ColorField } from "../projects/ColorField";
import { taskKeys } from "../tasks/useTasks";
import { filterKeys, type Label } from "./filters";

type Props = {
  open: boolean;
  onClose: () => void;
  /** The label to edit; a new label when missing. */
  label?: Label;
  onSaved?: (label: Label) => void;
};

function LabelForm({ label, onClose, onSaved }: Omit<Props, "open">) {
  const client = useQueryClient();
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState(label?.color ?? "grey");
  // Typed with its @, as in quick add, or without.
  const cleaned = name.trim().replace(/^@/, "");
  const save = useMutation({
    mutationFn: () => {
      const body = { name: cleaned, color };
      return label
        ? unwrap(api.PATCH("/api/v1/labels/{label_id}", { params: { path: { label_id: label.id } }, body }))
        : unwrap(api.POST("/api/v1/labels", { body }));
    },
    onSuccess: (saved) => {
      // Leave the page of the old name before its query runs again and fails.
      onSaved?.(saved);
      onClose();
      // Tasks show their labels, and saved filters follow a new name.
      for (const queryKey of [filterKeys.labels, filterKeys.saved, taskKeys.all]) void client.invalidateQueries({ queryKey });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (cleaned) save.mutate();
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle>{label ? "Edit label" : "Add label"}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            autoFocus
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            helperText="One word, such as waiting or home-office."
            slotProps={{ htmlInput: { maxLength: 100, autoCapitalize: "none" } }}
          />
          <ColorField value={color} onChange={setColor} />
          {save.isError && <Alert severity="error">{save.error.message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={!cleaned || save.isPending}>
          {label ? "Save" : "Add label"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Adds a label, or edits one: name and color (ORG-05). */
export function LabelDialog({ open, ...props }: Props) {
  return (
    <Dialog open={open} onClose={props.onClose} fullWidth maxWidth="xs">
      {open && <LabelForm {...props} />}
    </Dialog>
  );
}
