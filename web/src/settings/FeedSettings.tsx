import FeedsIcon from "@mui/icons-material/RssFeed";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteIcon from "@mui/icons-material/DeleteOutlined";
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, IconButton, InputAdornment, ListSubheader, MenuItem, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { localMoment } from "../activity/ActivityPage";
import { useProjects } from "../app/projects";
import { useMe } from "../app/session";
import { useSavedFilters } from "../filters/filters";
import { dayLabel, isoToday } from "../tasks/format";
import { SettingsSection } from "./SettingsSection";

type Feed = components["schemas"]["FeedOut"];

const ALL = "all";

function FeedCard({ feed, onChange, onDelete }: { feed: Feed; onChange: (wholeDays: boolean) => void; onDelete: () => void }) {
  const timezone = useMe().data?.timezone ?? "Europe/Brussels";
  const [copied, setCopied] = useState(false);
  const read = feed.last_read_at ? `Last read ${dayLabel(localMoment(feed.last_read_at, timezone).day, isoToday(timezone))}` : "Never read yet";
  return (
    <Box component="li" aria-label={feed.name} sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "center" }}>
        <Typography sx={{ fontWeight: 600, flexGrow: 1, overflowWrap: "anywhere" }}>{feed.name}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, mx: 1 }}>
          {read}
        </Typography>
        <IconButton aria-label={`Delete the feed ${feed.name}`} onClick={onDelete}>
          <DeleteIcon />
        </IconButton>
      </Stack>
      {feed.url ? (
        <TextField
          fullWidth
          size="small"
          label="Secret link"
          value={feed.url}
          sx={{ mt: 1 }}
          slotProps={{
            input: {
              readOnly: true,
              endAdornment: (
                <InputAdornment position="end">
                  <Tooltip title={copied ? "Copied" : "Copy"}>
                    <IconButton
                      edge="end"
                      aria-label={`Copy the link of ${feed.name}`}
                      onClick={async () => {
                        await navigator.clipboard?.writeText(feed.url ?? "");
                        setCopied(true);
                      }}
                    >
                      <ContentCopyIcon />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              ),
            },
          }}
        />
      ) : (
        <Typography variant="body2" color="text.secondary">
          The link still works but can no longer be shown. To get a new one, delete this feed and create it again.
        </Typography>
      )}
      <FormControlLabel control={<Checkbox checked={feed.whole_days} onChange={(e) => onChange(e.target.checked)} />} label="Include tasks without a time" />
      <Box role="status" sx={{ typography: "body2", color: "success.main" }}>
        {copied && "Copied."}
      </Box>
    </Box>
  );
}

/** iCal feeds (PLA-08): the tasks of a project or a filter in another calendar app. */
export function FeedSettings() {
  const client = useQueryClient();
  const feeds = useQuery({ queryKey: ["feeds"], queryFn: () => unwrap(api.GET("/api/v1/settings/feeds")) });
  const projects = useProjects().data ?? [];
  const filters = useSavedFilters().data ?? [];
  const [source, setSource] = useState(ALL);
  const [wholeDays, setWholeDays] = useState(true);
  const [deleting, setDeleting] = useState<Feed | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ["feeds"] });
  const create = useMutation({
    mutationFn: () => {
      const [kind, id] = source.split(":");
      return unwrap(api.POST("/api/v1/settings/feeds", { body: { whole_days: wholeDays, ...(kind === "project" ? { project_id: id } : kind === "filter" ? { filter_id: id } : {}) } }));
    },
    onSuccess: refresh,
  });
  const change = useMutation({
    mutationFn: ({ feed, whole_days }: { feed: Feed; whole_days: boolean }) => unwrap(api.PATCH("/api/v1/settings/feeds/{feed_id}", { params: { path: { feed_id: feed.id } }, body: { whole_days } })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (feed: Feed) => unwrap(api.DELETE("/api/v1/settings/feeds/{feed_id}", { params: { path: { feed_id: feed.id } } })),
    onSuccess: () => {
      setDeleting(null);
      return refresh();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };
  const error = create.error ?? change.error;
  return (
    <SettingsSection
      id="feeds"
      title="iCal feeds"
      icon={<FeedsIcon />}
      description={
        <>
          Show your tasks in another calendar app: subscribe to the link there. Anyone who has the link can read these tasks; delete the feed to cut it off.
        </>
      }
    >
      {feeds.isError && <Alert severity="error">Could not load the feeds: {feeds.error.message}</Alert>}
      {feeds.isSuccess && feeds.data.length > 0 && (
        <Stack component="ul" aria-label="iCal feeds" spacing={2} sx={{ listStyle: "none", p: 0, m: 0, mb: 3, maxWidth: 640 }}>
          {feeds.data.map((feed) => (
            <FeedCard key={feed.id} feed={feed} onChange={(whole_days) => change.mutate({ feed, whole_days })} onDelete={() => setDeleting(feed)} />
          ))}
        </Stack>
      )}
      <Box component="form" onSubmit={submit} aria-label="New iCal feed">
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
          <TextField select size="small" label="Tasks of" value={source} onChange={(e) => setSource(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value={ALL}>All tasks</MenuItem>
            <ListSubheader>Projects</ListSubheader>
            {projects.map((p) => (
              <MenuItem key={p.id} value={`project:${p.id}`}>
                {p.is_inbox ? "Inbox" : p.name}
              </MenuItem>
            ))}
            {filters.length > 0 && <ListSubheader>Filters</ListSubheader>}
            {filters.map((f) => (
              <MenuItem key={f.id} value={`filter:${f.id}`}>
                {f.name}
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel control={<Checkbox checked={wholeDays} onChange={(e) => setWholeDays(e.target.checked)} />} label="Include tasks without a time" />
          <Button type="submit" variant="contained" disabled={create.isPending}>
            Create feed
          </Button>
        </Stack>
      </Box>
      {error && <Alert severity="error" sx={{ mt: 1 }}>Not saved: {error.message}</Alert>}
      <Dialog open={deleting !== null} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete the feed “{deleting?.name}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>Calendar apps that use its link stop getting these tasks at once.</DialogContentText>
          {remove.isError && <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </SettingsSection>
  );
}
