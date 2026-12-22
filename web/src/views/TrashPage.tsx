import { Alert, Box, Button, CircularProgress, List, ListItem, ListItemText, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useProjects } from "../app/projects";
import { shortDay, plainTitle } from "../tasks/format";
import { fetchTrash, taskKeys, useSetDeleted } from "../tasks/useTasks";

/** Deleted tasks, latest first, each with Restore. */
export function TrashPage() {
  const query = useQuery({ queryKey: taskKeys.trash, queryFn: fetchTrash });
  const projects = useProjects();
  const restore = useSetDeleted();
  const projectName = (id: string) => {
    const project = projects.data?.find((p) => p.id === id);
    return !project || project.is_inbox ? "Inbox" : project.name;
  };
  return (
    <>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600, mb: 1 }}>
        Trash
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Deleted tasks, with the sub-tasks deleted along with them.
      </Typography>
      {query.isPending && (
        <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
          <CircularProgress aria-label="Loading the trash" />
        </Box>
      )}
      {query.isError && <Alert severity="error">Could not load the trash: {query.error.message}</Alert>}
      {restore.isError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => restore.reset()}>
          Not restored: {restore.error.message}
        </Alert>
      )}
      {query.isSuccess && query.data.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
          The trash is empty.
        </Typography>
      )}
      {query.isSuccess && query.data.length > 0 && (
        <List aria-label="Deleted tasks" disablePadding>
          {query.data.map((task) => (
            <ListItem
              key={task.id}
              divider
              secondaryAction={
                <Button size="small" aria-label={`Restore ${plainTitle(task.content)}`} disabled={restore.isPending} onClick={() => restore.mutate({ task, deleted: false })}>
                  Restore
                </Button>
              }
              sx={{ pr: 12 }}
            >
              <ListItemText
                primary={plainTitle(task.content)}
                secondary={`${projectName(task.project_id)} · deleted ${task.deleted_at ? shortDay(task.deleted_at.slice(0, 10)) : ""}`}
                slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
              />
            </ListItem>
          ))}
        </List>
      )}
    </>
  );
}
