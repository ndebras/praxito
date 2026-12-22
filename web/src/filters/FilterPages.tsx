import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import SearchIcon from "@mui/icons-material/Search";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogTitle,
  IconButton,
  InputAdornment,
  Menu,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { api, unwrap } from "../api/client";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { FavoriteItem } from "../favorites/FavoriteItem";
import { isoToday } from "../tasks/format";
import { SelectButton } from "../selection/selection";
import { TaskList } from "../tasks/TaskList";
import { FilterDialog, QUERY_HELP } from "./FilterDialog";
import { FilterResults, FilterViewBar, useFilterOptions } from "./FilterResults";
import { filterKeys, searchTasks, useLabels, useSavedFilters, type SavedFilter } from "./filters";
import { LabelMenu } from "./LabelMenu";

function Title({ children, actions, subtitle }: { children: ReactNode; actions?: ReactNode; subtitle?: string }) {
  return (
    <Stack direction="row" sx={{ alignItems: "flex-start", justifyContent: "space-between", mb: 2 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h5" component="h1" sx={{ fontWeight: 600 }}>
          {children}
        </Typography>
        {subtitle && (
          <Typography variant="body2" color="text.secondary" sx={{ fontFamily: "monospace", overflowWrap: "anywhere" }}>
            {subtitle}
          </Typography>
        )}
      </Box>
      {actions}
    </Stack>
  );
}

function FilterMenu({ filter }: { filter: SavedFilter }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE("/api/v1/filters/{filter_id}", { params: { path: { filter_id: filter.id } } })),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: filterKeys.saved });
      navigate("/today");
    },
  });
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton aria-label="Filter actions" onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreHorizIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        <MenuItem onClick={() => (close(), setEditing(true))}>Edit filter</MenuItem>
        <FavoriteItem kind="filter" item={filter} onClose={close} />
        <MenuItem onClick={() => (close(), setConfirming(true))} sx={{ color: "error.main" }}>
          Delete filter
        </MenuItem>
      </Menu>
      <FilterDialog open={editing} filter={filter} onClose={() => setEditing(false)} />
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Delete “{filter.name}”?</DialogTitle>
        {remove.isError && <Alert severity="error" sx={{ mx: 3 }}>{remove.error.message}</Alert>}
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

/** A saved filter and the tasks it finds (FIL-02). */
export function FilterPage() {
  const { filterId } = useParams();
  const options = useFilterOptions(`filter:${filterId}`);
  const filters = useSavedFilters();
  const filter = filters.data?.find((f) => f.id === filterId);
  if (filters.isPending || (!filter && filters.isFetching)) return <CircularProgress aria-label="Loading" />;
  if (!filter) return <Navigate to="/today" replace />;
  return (
    <>
      <Title subtitle={filter.query} actions={<FilterMenu filter={filter} />}>
        {filter.name}
      </Title>
      <FilterViewBar options={options} />
      <FilterResults query={filter.query} label={`${filter.name} tasks`} options={options} />
    </>
  );
}

/** Open tasks with a label (ORG-05), through the filter `@name`. */
export function LabelPage() {
  const { labelName = "" } = useParams();
  const options = useFilterOptions(`label:${labelName}`);
  const label = useLabels().data?.find((l) => l.name.toLowerCase() === labelName.toLowerCase());
  return (
    <>
      <Title actions={label && <LabelMenu key={label.id} label={label} />}>@{labelName}</Title>
      <FilterViewBar options={options} />
      <FilterResults query={`@${labelName}`} label={`@${labelName} tasks`} options={options} />
    </>
  );
}

function SearchResults({ words }: { words: string }) {
  const me = useMe();
  const today = isoToday(me.data?.timezone ?? "Europe/Brussels");
  const projects = new Map((useProjects().data ?? []).map((p) => [p.id, p]));
  const found = useQuery({ queryKey: filterKeys.search(words), queryFn: () => searchTasks(words) });
  if (found.isPending) return <CircularProgress aria-label="Searching" />;
  if (found.isError) return <Alert severity="error">Search failed: {found.error.message}</Alert>;
  if (found.data.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
        No task holds these words.
      </Typography>
    );
  }
  return (
    <>
      <SelectButton />
      <TaskList label="Search results" tasks={found.data} today={today} projects={projects} />
    </>
  );
}

/** Full-text search (FIL-04) or a filter query typed on the spot (FIL-01). */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "filter" ? "filter" : "words";
  const current = params.get("q") ?? "";
  const [text, setText] = useState(current);
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setParams(text.trim() ? { q: text.trim(), ...(mode === "filter" ? { mode } : {}) } : mode === "filter" ? { mode } : {});
  };
  const switchMode = (next: "words" | "filter" | null) => {
    if (!next) return;
    setParams({ ...(current ? { q: current } : {}), ...(next === "filter" ? { mode: next } : {}) });
  };
  return (
    <>
      <Title
        actions={
          <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_e, next) => switchMode(next)} aria-label="Search mode">
            <ToggleButton value="words">Words</ToggleButton>
            <ToggleButton value="filter">Filter</ToggleButton>
          </ToggleButtonGroup>
        }
      >
        Search
      </Title>
      <Box component="form" onSubmit={submit} role="search" sx={{ mb: 2 }}>
        <TextField
          fullWidth
          autoFocus
          label={mode === "filter" ? "Filter query" : "Words in titles and descriptions"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          helperText={mode === "filter" ? QUERY_HELP : "Every word must match, as the start of a word; accents and case are ignored."}
          slotProps={{
            htmlInput: { maxLength: mode === "filter" ? 1000 : 200, spellCheck: false },
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton type="submit" aria-label="Search" edge="end">
                    <SearchIcon />
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />
      </Box>
      {current && mode === "words" && <SearchResults words={current} />}
      {current && mode === "filter" && (
        <>
          <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
            <Button size="small" onClick={() => setSaving(true)}>
              Save as a filter
            </Button>
            <SelectButton />
          </Stack>
          <FilterResults query={current} label="Filter results" />
          <FilterDialog open={saving} initialQuery={current} onClose={() => setSaving(false)} onSaved={(f) => navigate(`/filters/${f.id}`)} />
        </>
      )}
    </>
  );
}
