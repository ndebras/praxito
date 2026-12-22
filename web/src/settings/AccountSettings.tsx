import AccountIcon from "@mui/icons-material/AccountCircleOutlined";
import { Alert, Button } from "@mui/material";
import { useMutation } from "@tanstack/react-query";
import { signOut, useMe } from "../app/session";
import { SettingsSection } from "./SettingsSection";

/** Who is signed in, and the only way out of the session. */
export function AccountSettings() {
  const me = useMe().data;
  const leave = useMutation({
    mutationFn: () => signOut(me?.csrf_token ?? ""),
    onSuccess: () => window.location.assign("/"),
  });
  return (
    <SettingsSection
      id="account"
      title="Account"
      icon={<AccountIcon />}
      description={
        <>
          Signed in with GitHub as <strong>{me?.github_login}</strong>.
        </>
      }
    >
      <Button variant="outlined" disabled={!me || leave.isPending} onClick={() => leave.mutate()}>
        Sign out
      </Button>
      {leave.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          Could not sign out. Check your connection and try again.
        </Alert>
      )}
    </SettingsSection>
  );
}
