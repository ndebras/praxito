import CircleIcon from "@mui/icons-material/Circle";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import { PROJECT_COLORS } from "../projects/colors";
import { filterKeys, queryProblem, type SavedFilter } from "./filters";
import { QueryProblemText } from "./QueryProblemText";

type Props = {
  open: boolean;
  onClose: () => void;
  /** The filter to edit; a new filter when missing. */
  filter?: SavedFilter;
  /** The query of a new filter. */
  initialQuery?: string;
  onSaved?: (filter: SavedFilter) => void;
};

export const QUERY_HELP =
  "Combine terms with & (and), | (or), ! (not) and parentheses, e.g. (today | overdue) & #Work & !@waiting. " +
  "Terms: today, overdue, 7 days, no date, p1, #Project, ##Project, /Section, @label, search: words…";

function FilterForm({ filter, initialQuery, onClose, onSaved }: Omit<Props, "open">) {
  const client = useQueryClient();
  const [name, setName] = useState(filter?.name ?? "");
  const [query, setQuery] = useState(filter?.query ?? initialQuery ?? "");
  const [color, setColor] = useState(filter?.color ?? "grey");
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), query: query.trim(), color };
      return filter
        ? unwrap(api.PATCH("/api/v1/filters/{filter_id}", { params: { path: { filter_id: filter.id } }, body }))
        : unwrap(api.POST("/api/v1/filters", { body }));
    },
    onSuccess: async (saved) => {
      // The filter's page needs the new list: wait for it before going there.
      await client.invalidateQueries({ queryKey: filterKeys.saved });
      onSaved?.(saved);
      onClose();
    },
  });
  const problem = save.isError ? queryProblem(save.error) : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && query.trim()) save.mutate();
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle>{filter ? "Edit filter" : "Add filter"}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField autoFocus label="Name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <TextField
            label="Query"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (save.isError) save.reset();
            }}
            error={problem !== null}
            multiline
            slotProps={{ htmlInput: { maxLength: 1000, spellCheck: false, "aria-describedby": "filter-query-help" } }}
          />
          {problem ? (
            <QueryProblemText query={query.trim()} problem={problem} />
          ) : (
            <Typography id="filter-query-help" variant="caption" color="text.secondary">
              {QUERY_HELP}
            </Typography>
          )}
          <TextField select label="Color" value={color} onChange={(e) => setColor(e.target.value)}>
            {Object.entries(PROJECT_COLORS).map(([key, hex]) => (
              <MenuItem key={key} value={key}>
                <CircleIcon fontSize="small" sx={{ color: hex, mr: 1 }} />
                {key[0].toUpperCase() + key.slice(1)}
              </MenuItem>
            ))}
            {!(color in PROJECT_COLORS) && <MenuItem value={color}>{color}</MenuItem>}
          </TextField>
          {save.isError && !problem && <Alert severity="error">{save.error.message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={!name.trim() || !query.trim() || save.isPending}>
          {filter ? "Save" : "Add filter"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Saves a filter query under a name (FIL-02); a query that cannot run is underlined. */
export function FilterDialog({ open, ...props }: Props) {
  return (
    <Dialog open={open} onClose={props.onClose} fullWidth maxWidth="sm">
      {open && <FilterForm {...props} />}
    </Dialog>
  );
}
