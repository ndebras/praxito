import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";

/** Archived top-level projects, each with Restore (which also restores its sub-projects). */
export function ArchivedProjects({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const all = useQuery({
    queryKey: ["projects", "with-archived"],
    queryFn: () => unwrap(api.GET("/api/v1/projects", { params: { query: { include_archived: true } } })),
    enabled: open,
  });
  const restore = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/api/v1/projects/{project_id}/unarchive", { params: { path: { project_id: id } } })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  const archived = (all.data ?? []).filter((p) => p.is_archived);
  const ids = new Set(archived.map((p) => p.id));
  const roots = archived.filter((p) => !p.parent_id || !ids.has(p.parent_id));

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Archived projects</DialogTitle>
      <DialogContent>
        {all.isSuccess && roots.length === 0 && <Typography color="text.secondary">No archived project.</Typography>}
        {all.isError && <Alert severity="error">{all.error.message}</Alert>}
        {restore.isError && <Alert severity="error">{restore.error.message}</Alert>}
        <List aria-label="Archived projects">
          {roots.map((p) => (
            <ListItem
              key={p.id}
              disableGutters
              secondaryAction={
                <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(p.id)} aria-label={`Restore ${p.name}`}>
                  Restore
                </Button>
              }
            >
              <ListItemText primary={p.name} />
            </ListItem>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
