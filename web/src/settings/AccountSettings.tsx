import AccountIcon from "@mui/icons-material/AccountCircleOutlined";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "@mui/material";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { signOut, useMe } from "../app/session";
import { useOffline } from "../offline/network";
import { queue, useUnsentCount } from "../offline/queue";
import { sendChanges } from "../offline/sendChanges";
import { SettingsSection } from "./SettingsSection";

/** Who is signed in, and the only way out of the session. */
export function AccountSettings() {
  const me = useMe().data;
  const offline = useOffline();
  const unsent = useUnsentCount();
  const [asking, setAsking] = useState(false);
  const leave = useMutation({
    mutationFn: () => signOut(me?.csrf_token ?? ""),
    onSuccess: () => window.location.assign("/"),
    onError: () => setAsking(false),
  });
  const send = useMutation({
    mutationFn: sendChanges,
    // Refused sentences are left: the question stays, with their number.
    onSuccess: () => queue.all().length === 0 && leave.mutate(),
  });
  const close = () => {
    setAsking(false);
    send.reset();
  };
  const busy = leave.isPending || send.isPending;
  return (
    <SettingsSection
      id="account"
      title="Account"
      icon={<AccountIcon />}
      description={
        <>
          Signed in with GitHub as <strong>{me?.github_login}</strong>. Signing out erases the tasks kept on this device.
        </>
      }
    >
      <Button variant="outlined" disabled={!me || busy} onClick={() => (unsent > 0 ? setAsking(true) : leave.mutate())}>
        Sign out
      </Button>
      {leave.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {offline ? "You are offline. Signing out needs the network." : "Could not sign out. Check your connection and try again."} Nothing was erased.
        </Alert>
      )}
      <Dialog open={asking} onClose={close} aria-labelledby="unsent-title">
        <DialogTitle id="unsent-title">
          {unsent} change{unsent === 1 ? " is" : "s are"} not sent
        </DialogTitle>
        <DialogContent>
          <DialogContentText>Signing out erases this device, with what you did without the network and the server does not have.</DialogContentText>
          {offline && (
            <Alert severity="info" sx={{ mt: 2 }}>
              You are offline. Both sending and signing out need the network.
            </Alert>
          )}
          {send.isError && !offline && (
            <Alert severity="error" sx={{ mt: 2 }}>
              Not sent: the server does not answer. Nothing was erased.
            </Alert>
          )}
          {send.isSuccess && unsent > 0 && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              What is left was refused: correct it in Waiting, or sign out without it.
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap" }}>
          <Button onClick={close}>Cancel</Button>
          <Button color="error" disabled={busy || offline} onClick={() => leave.mutate()}>
            Sign out and lose {unsent === 1 ? "it" : "them"}
          </Button>
          <Button variant="contained" disabled={busy || offline} onClick={() => send.mutate()}>
            Send first
          </Button>
        </DialogActions>
      </Dialog>
    </SettingsSection>
  );
}
