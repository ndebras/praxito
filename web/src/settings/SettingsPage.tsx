import TokensIcon from "@mui/icons-material/KeyOutlined";
import ExportIcon from "@mui/icons-material/FileDownloadOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { dayLabel, isoToday, localMoment } from "../tasks/format";
import { NeedsNetwork } from "../offline/OfflineNotice";
import { AccountSettings } from "./AccountSettings";
import { useOffline } from "../offline/network";
import { AgendaSettings } from "./AgendaSettings";
import { ConnectionSettings } from "./ConnectionSettings";
import { FeedSettings } from "./FeedSettings";
import { VacationSettings } from "../vacation/VacationSettings";
import { Notifications } from "./Notifications";
import { SettingsSection } from "./SettingsSection";
import { ShareSettings } from "./ShareSettings";
import { SwipeSettings } from "./SwipeSettings";

type Token = components["schemas"]["ApiTokenOut"];
type NewToken = components["schemas"]["NewApiTokenOut"];

const LIFETIMES = [
  { label: "No end", days: "" },
  { label: "30 days", days: "30" },
  { label: "90 days", days: "90" },
  { label: "1 year", days: "365" },
];

function NewTokenForm({ onCreated }: { onCreated: (token: NewToken) => void }) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(true);
  const [days, setDays] = useState("");
  const create = useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/tokens", { body: { name: name.trim(), can_write: canWrite, days: days ? Number(days) : null } })),
    onSuccess: (token) => {
      void client.invalidateQueries({ queryKey: ["tokens"] });
      setName("");
      onCreated(token);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) create.mutate();
  };
  return (
    <Box component="form" onSubmit={submit} aria-label="New API token">
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
        <TextField size="small" label="Token name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
        <TextField size="small" select label="Lifetime" value={days} onChange={(e) => setDays(e.target.value)} sx={{ minWidth: 120 }}>
          {LIFETIMES.map((l) => (
            <MenuItem key={l.label} value={l.days}>
              {l.label}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel control={<Checkbox checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />} label="Can make changes" />
        <Button type="submit" variant="contained" disabled={!name.trim() || create.isPending}>
          Create token
        </Button>
      </Stack>
      {create.isError && <Alert severity="error" sx={{ mt: 1 }}>{create.error.message}</Alert>}
    </Box>
  );
}

function tokenDetails(token: Token, timezone: string, today: string): string {
  const when = (iso: string) => dayLabel(localMoment(iso, timezone).day, today);
  return [
    token.can_write ? "Read and write" : "Read only",
    `${token.prefix}…`,
    token.last_used_at ? `last used ${when(token.last_used_at)}` : "never used",
    token.expires_at ? `ends ${when(token.expires_at)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How to install the praxito command (API-05), served by the app itself. */
function CommandLine() {
  const server = window.location.origin;
  const lines = [
    "mkdir -p ~/.local/bin",
    `curl -fsSL ${server}/cli/praxito -o ~/.local/bin/praxito`,
    "chmod +x ~/.local/bin/praxito",
    `praxito login ${server}`,
  ];
  return (
    <Box component="section" aria-labelledby="cli-title" sx={{ mt: 2 }}>
      <Typography id="cli-title" variant="subtitle2" component="h3">
        Command line
      </Typography>
      <Typography variant="body2" color="text.secondary">
        The <code>praxito</code> command adds, lists and completes tasks from a terminal (Ubuntu, WSL). Install it, then give it a token created above:
      </Typography>
      <Box component="pre" aria-label="Installation of the command" sx={{ p: 1, mt: 1, mb: 0, bgcolor: "action.hover", borderRadius: 1, overflowX: "auto", fontSize: 13 }}>
        {lines.join("\n")}
      </Box>
    </Box>
  );
}

function Tokens() {
  const client = useQueryClient();
  const me = useMe();
  const timezone = me.data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone);
  const list = useQuery({ queryKey: ["tokens"], queryFn: () => unwrap(api.GET("/api/v1/tokens")) });
  const [created, setCreated] = useState<NewToken | null>(null);
  const [revoking, setRevoking] = useState<Token | null>(null);
  const [copied, setCopied] = useState(false);
  const revoke = useMutation({
    mutationFn: (token: Token) => unwrap(api.DELETE("/api/v1/tokens/{token_id}", { params: { path: { token_id: token.id } } })),
    onSuccess: () => {
      setRevoking(null);
      void client.invalidateQueries({ queryKey: ["tokens"] });
    },
  });
  return (
    <SettingsSection
      id="tokens"
      title="API tokens"
      icon={<TokensIcon />}
      description={
        <>
          For scripts and other apps: send the token as <code>Authorization: Bearer …</code> to <code>/api/v1</code>. Its changes show under its name in the activity.
        </>
      }
    >
      <NewTokenForm onCreated={(token) => (setCopied(false), setCreated(token))} />
      {list.isPending && <CircularProgress aria-label="Loading tokens" sx={{ mt: 2 }} />}
      {list.isError && <Alert severity="error">Could not load tokens: {list.error.message}</Alert>}
      {list.isSuccess && list.data.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 2 }}>
          No token yet.
        </Typography>
      )}
      {list.isSuccess && list.data.length > 0 && (
        <List aria-label="API tokens">
          {list.data.map((token) => (
            <ListItem key={token.id} disableGutters secondaryAction={<Button color="error" onClick={() => setRevoking(token)}>Revoke</Button>}>
              <ListItemText primary={token.name} secondary={tokenDetails(token, timezone, today)} />
            </ListItem>
          ))}
        </List>
      )}
      <CommandLine />
      <Dialog open={created !== null} onClose={() => setCreated(null)} aria-labelledby="new-token-title">
        <DialogTitle id="new-token-title">Token “{created?.name}” created</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>Copy it now: it will not be shown again.</DialogContentText>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Box component="code" aria-label="New token" sx={{ p: 1, bgcolor: "action.hover", borderRadius: 1, overflowWrap: "anywhere" }}>
              {created?.token}
            </Box>
            <IconButton
              aria-label="Copy the token"
              onClick={async () => {
                await navigator.clipboard?.writeText(created?.token ?? "");
                setCopied(true);
              }}
            >
              <ContentCopyIcon />
            </IconButton>
          </Stack>
          {copied && (
            <Typography variant="body2" color="success.main" sx={{ mt: 1 }}>
              Copied.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreated(null)}>Done</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={revoking !== null} onClose={() => setRevoking(null)}>
        <DialogTitle>Revoke “{revoking?.name}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>Apps using this token lose access at once.</DialogContentText>
          {revoke.isError && <Alert severity="error" sx={{ mt: 2 }}>{revoke.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRevoking(null)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={revoke.isPending} onClick={() => revoking && revoke.mutate(revoking)}>
            Revoke
          </Button>
        </DialogActions>
      </Dialog>
    </SettingsSection>
  );
}

function Export() {
  return (
    <SettingsSection
      id="export"
      title="Export"
      icon={<ExportIcon />}
      description={
        <>
          Download everything (projects, sections, labels, filters and tasks) as JSON, or the tasks as a CSV file for a spreadsheet.
        </>
      }
    >
      <Stack direction="row" spacing={2}>
        <Button variant="outlined" href="/api/v1/export?format=json" download>
          Export as JSON
        </Button>
        <Button variant="outlined" href="/api/v1/export?format=csv" download>
          Export tasks as CSV
        </Button>
      </Stack>
    </SettingsSection>
  );
}

/** The cards of the page, in their order. */
const SUBJECTS = [
  { id: "notifications", title: "Notifications" },
  { id: "gestures", title: "Swipe gestures" },
  { id: "vacation", title: "Vacation" },
  { id: "agendas", title: "Appointments" },
  { id: "feeds", title: "iCal feeds" },
  { id: "share", title: "Add from a web page" },
  { id: "connections", title: "Connected apps" },
  { id: "tokens", title: "API tokens" },
  { id: "export", title: "Export" },
  { id: "account", title: "Account" },
];

/** Account settings: notifications, vacation, appointments, iCal feeds, connected apps (MCP-11), API tokens (API-02), export (API-07) and sign-out. */
export function SettingsPage() {
  const offline = useOffline();
  return (
    <>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 600 }}>
        Settings
      </Typography>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 4, mt: 3 }}>
        <List component="nav" aria-label="Settings" dense sx={{ display: { xs: "none", lg: "block" }, position: "sticky", top: 88, width: 180, flexShrink: 0, py: 0 }}>
          {SUBJECTS.map(({ id, title }) => (
            <ListItemButton key={id} component="a" href={`#${id}`} sx={{ borderRadius: 1 }}>
              <ListItemText primary={title} />
            </ListItemButton>
          ))}
        </List>
        <Stack spacing={3} sx={{ flexGrow: 1, minWidth: 0, maxWidth: 760 }}>
          <NeedsNetwork what="Most settings need">
            <Notifications />
          </NeedsNetwork>
          <SwipeSettings />
          {!offline && (
            <>
              <VacationSettings />
              <AgendaSettings />
              <FeedSettings />
            </>
          )}
          <ShareSettings />
          {!offline && (
            <>
              <ConnectionSettings />
              <Tokens />
              <Export />
            </>
          )}
          <AccountSettings />
          <Typography variant="caption" color="text.disabled" sx={{ textAlign: "center" }}>
            Praxito {__APP_VERSION__}
          </Typography>
        </Stack>
      </Box>
    </>
  );
}
