import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Typography } from "@mui/material";
import { useArchivedSections, useSectionChange } from "./sections";

/** Archived sections of a project, each with Restore, which brings its tasks back too (ORG-03). */
export function ArchivedSections({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  const archived = useArchivedSections(projectId, open);
  const change = useSectionChange();
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Archived sections</DialogTitle>
      <DialogContent>
        {archived.data?.length === 0 && <Typography color="text.secondary">No archived section.</Typography>}
        {archived.isError && <Alert severity="error">{archived.error.message}</Alert>}
        {change.isError && <Alert severity="error">{change.error.message}</Alert>}
        <List aria-label="Archived sections">
          {(archived.data ?? []).map((section) => (
            <ListItem
              key={section.id}
              disableGutters
              secondaryAction={
                <Button size="small" disabled={change.isPending} onClick={() => change.mutate({ kind: "unarchive", section })} aria-label={`Restore ${section.name}`}>
                  Restore
                </Button>
              }
            >
              <ListItemText primary={section.name} slotProps={{ primary: { sx: { overflowWrap: "anywhere", pr: 4 } } }} />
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
