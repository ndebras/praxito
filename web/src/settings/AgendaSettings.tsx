import AppointmentsIcon from "@mui/icons-material/EventOutlined";
import { Alert, Box, Button, Chip, List, ListItem, ListItemText, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { SettingsSection } from "./SettingsSection";

type Agenda = components["schemas"]["AgendaOut"];
type Kind = Agenda["kind"];
type NewAgenda = components["schemas"]["IcsAgendaIn"] | components["schemas"]["ExchangeAgendaIn"];

const KIND_LABELS: Record<Kind, string> = { ics: "iCal link", exchange: "Exchange account" };
const STATUS_LABELS: Record<Agenda["status"], string | null> = {
  ok: null,
  failed: "does not answer",
  locked: "disconnect it, then connect it again",
};

const EMPTY = { url: "", server: "", email: "", password: "" };

/** Adds an agenda; the server reads it once before keeping it. */
function ConnectForm({ onConnected }: { onConnected: () => void }) {
  const [kind, setKind] = useState<Kind>("ics");
  const [values, setValues] = useState(EMPTY);
  const connect = useMutation({
    mutationFn: (body: NewAgenda) => unwrap(api.POST("/api/v1/settings/agendas", { body })),
    onSuccess: () => {
      setValues(EMPTY);
      onConnected();
    },
  });
  const url = values.url.trim();
  // A server copied from a browser comes with its address around it.
  const server = values.server.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const email = values.email.trim();
  const wrongUrl = url !== "" && !/^(https|webcal):\/\/[^\s/]+\/\S*$/.test(url);
  const ready = kind === "ics" ? url !== "" && !wrongUrl : server !== "" && email.includes("@") && values.password !== "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) connect.mutate(kind === "ics" ? { kind, url } : { kind, server, email, password: values.password });
  };
  const field = (name: keyof typeof EMPTY) => ({ size: "small" as const, value: values[name], onChange: (e: { target: { value: string } }) => setValues({ ...values, [name]: e.target.value }) });
  return (
    <Box component="form" onSubmit={submit} aria-label="Connect an agenda" autoComplete="off">
      <Stack spacing={2} sx={{ maxWidth: 480, alignItems: "stretch" }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          aria-label="Kind of agenda"
          value={kind}
          onChange={(_, next: Kind | null) => {
            if (!next) return;
            setKind(next);
            connect.reset();
          }}
          sx={{ "& .MuiToggleButton-root": { textTransform: "none" } }}
        >
          <ToggleButton value="ics">{KIND_LABELS.ics}</ToggleButton>
          <ToggleButton value="exchange">{KIND_LABELS.exchange}</ToggleButton>
        </ToggleButtonGroup>
        {kind === "ics" ? (
          <TextField
            {...field("url")}
            label="iCal (ICS) link"
            error={wrongUrl}
            helperText={wrongUrl ? "A link that starts with https:// or webcal://" : "Publish the calendar in your agenda, then copy its ICS link."}
            slotProps={{ htmlInput: { maxLength: 2000, inputMode: "url" } }}
          />
        ) : (
          <>
            <TextField {...field("server")} label="Server" placeholder="ex.example.com" helperText="The address of your webmail (Outlook on the web)." slotProps={{ htmlInput: { maxLength: 300, inputMode: "url", autoCapitalize: "none" } }} />
            <TextField {...field("email")} label="Email address" type="email" slotProps={{ htmlInput: { maxLength: 320 } }} />
            <TextField {...field("password")} label="Password" type="password" slotProps={{ htmlInput: { maxLength: 500, autoComplete: "new-password" } }} />
          </>
        )}
        <Button type="submit" variant="contained" disabled={!ready || connect.isPending} sx={{ alignSelf: "flex-start" }}>
          {connect.isPending ? "Checking…" : "Connect"}
        </Button>
        {connect.isError && <Alert severity="error">Not connected: {connect.error.message}</Alert>}
      </Stack>
    </Box>
  );
}

/** The external agendas whose appointments show on the calendar (PLA-09). */
export function AgendaSettings() {
  const client = useQueryClient();
  const agendas = useQuery({ queryKey: ["agendas"], queryFn: () => unwrap(api.GET("/api/v1/settings/agendas")) });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["agendas"] });
    void client.invalidateQueries({ queryKey: ["appointments"] });
  };
  const disconnect = useMutation({
    mutationFn: (agenda: Agenda) => unwrap(api.DELETE("/api/v1/settings/agendas/{agenda_id}", { params: { path: { agenda_id: agenda.id } } })),
    onSuccess: refresh,
  });
  return (
    <SettingsSection
      id="agendas"
      title="Appointments"
      icon={<AppointmentsIcon />}
      description={
        <>
          Show the appointments of your other agendas on the calendar, read-only. Links and passwords are kept encrypted.
        </>
      }
    >
      {agendas.isError && <Alert severity="error">Could not load the agendas: {agendas.error.message}</Alert>}
      {agendas.isSuccess && agendas.data.length > 0 && (
        <List aria-label="Connected agendas" disablePadding sx={{ mb: 1 }}>
          {agendas.data.map((agenda) => {
            const problem = STATUS_LABELS[agenda.status];
            return (
              <ListItem
                key={agenda.id}
                disableGutters
                secondaryAction={
                  <Button color="error" aria-label={`Disconnect ${agenda.name}`} disabled={disconnect.isPending} onClick={() => disconnect.mutate(agenda)}>
                    Disconnect
                  </Button>
                }
                sx={{ pr: 14 }}
              >
                <ListItemText primary={agenda.name} secondary={KIND_LABELS[agenda.kind]} sx={{ overflowWrap: "anywhere" }} />
                {problem && <Chip size="small" color="warning" label={problem} />}
              </ListItem>
            );
          })}
        </List>
      )}
      {disconnect.isError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Not disconnected: {disconnect.error.message}
        </Alert>
      )}
      <ConnectForm onConnected={refresh} />
    </SettingsSection>
  );
}
