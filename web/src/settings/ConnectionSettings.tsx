import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, List, ListItem, ListItemText, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { localMoment } from "../activity/ActivityPage";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { dayLabel, isoToday } from "../tasks/format";
import { SettingsSection } from "./SettingsSection";

type Connection = components["schemas"]["ConnectionOut"];

const RIGHTS: [string, string][] = [
  ["tasks:read", "read"],
  ["tasks:write", "change"],
  ["tasks:delete", "delete"],
];

function details(connection: Connection, timezone: string, today: string): string {
  const when = (iso: string) => {
    const { day, time } = localMoment(iso, timezone);
    return `${dayLabel(day, today)} ${time}`;
  };
  const rights = RIGHTS.filter(([scope]) => connection.scopes.includes(scope)).map(([, name]) => name);
  const site = connection.site && connection.site !== connection.client ? `${connection.site} · ` : "";
  // The last use is known to the hour.
  return `${site}Can ${rights.join(", ")} · allowed ${when(connection.created_at)} · last used around ${when(connection.renewed_at)}`;
}

/** The apps that use Praxito through its MCP server, such as Claude, and the end of their access (MCP-11). */
export function ConnectionSettings() {
  const client = useQueryClient();
  const timezone = useMe().data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone);
  const list = useQuery({ queryKey: ["connections"], queryFn: () => unwrap(api.GET("/api/v1/connections")) });
  const [revoking, setRevoking] = useState<Connection | null>(null);
  const revoke = useMutation({
    mutationFn: (connection: Connection) => unwrap(api.DELETE("/api/v1/connections/{connection_id}", { params: { path: { connection_id: connection.id } } })),
    onSuccess: () => setRevoking(null),
    onSettled: () => client.invalidateQueries({ queryKey: ["connections"] }),
  });
  const close = () => {
    setRevoking(null);
    revoke.reset();
  };
  return (
    <SettingsSection
      id="connections"
      title="Connected apps"
      icon={<HubOutlinedIcon />}
      description="Claude and the other apps you allowed to use your tasks. An access ends by itself after 30 days without use."
    >
      {list.isPending && <CircularProgress aria-label="Loading connected apps" />}
      {list.isError && <Alert severity="error">Could not load the connected apps: {list.error.message}</Alert>}
      {list.data?.length === 0 && <Typography color="text.secondary">No connected app.</Typography>}
      {!!list.data?.length && (
        <List aria-label="Connected apps" disablePadding>
          {list.data.map((connection) => (
            <ListItem
              key={connection.id}
              disableGutters
              secondaryAction={
                <Button color="error" aria-label={`Revoke ${connection.client}`} aria-describedby={`connection-${connection.id}`} onClick={() => setRevoking(connection)}>
                  Revoke
                </Button>
              }
            >
              <ListItemText primary={connection.client} secondary={details(connection, timezone, today)} slotProps={{ secondary: { id: `connection-${connection.id}` } }} sx={{ pr: 6, overflowWrap: "anywhere" }} />
            </ListItem>
          ))}
        </List>
      )}
      <Dialog open={revoking !== null} onClose={close} aria-labelledby="revoke-connection-title">
        <DialogTitle id="revoke-connection-title">Revoke the access of “{revoking?.client}”?</DialogTitle>
        <DialogContent>
          {revoking && <DialogContentText sx={{ mb: 1 }}>{details(revoking, timezone, today)}</DialogContentText>}
          <DialogContentText>It loses access to your tasks at once. To use it again, connect it again from that app.</DialogContentText>
          {revoke.isError && <Alert severity="error" sx={{ mt: 2 }}>{revoke.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button color="error" variant="contained" disabled={revoke.isPending} onClick={() => revoking && revoke.mutate(revoking)}>
            Revoke
          </Button>
        </DialogActions>
      </Dialog>
    </SettingsSection>
  );
}
