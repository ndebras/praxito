import NotificationsIcon from "@mui/icons-material/NotificationsOutlined";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, unwrap } from "../api/client";
import { ReminderSettings } from "./ReminderSettings";
import { SettingsSection } from "./SettingsSection";

/** The VAPID key as the bytes PushManager.subscribe wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function supported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Reminders as notifications on this device (Web Push), and a test (NOT-01). */
export function Notifications() {
  const config = useQuery({ queryKey: ["push-config"], queryFn: () => unwrap(api.GET("/api/v1/push/config")) });
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    currentSubscription().then((s) => live && setSubscribed(s !== null), () => live && setSubscribed(false));
    return () => {
      live = false;
    };
  }, []);
  const enable = useMutation({
    mutationFn: async () => {
      const key = config.data?.public_key;
      if (!key) throw new Error("notifications are not set up on the server");
      if ((await Notification.requestPermission()) !== "granted") throw new Error("notifications are blocked for Praxito in this browser");
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      const json = subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await unwrap(api.POST("/api/v1/push/subscriptions", { body: { endpoint: json.endpoint, keys: json.keys } }));
    },
    onSuccess: () => setSubscribed(true),
  });
  const disable = useMutation({
    mutationFn: async () => {
      const subscription = await currentSubscription();
      if (subscription) {
        await unwrap(api.POST("/api/v1/push/unsubscribe", { body: { endpoint: subscription.endpoint } }));
        await subscription.unsubscribe();
      }
    },
    onSuccess: () => setSubscribed(false),
  });
  const test = useMutation({ mutationFn: () => unwrap(api.POST("/api/v1/push/test")) });

  return (
    <SettingsSection
      id="notifications"
      title="Notifications"
      icon={<NotificationsIcon />}
      description={
        <>
          Reminders arrive as notifications on every device turned on here. On an iPhone, add Praxito to the Home Screen first (Share › Add to Home Screen), then open it from there.
        </>
      }
    >
      {config.isSuccess && !config.data.public_key && <Alert severity="info">Notifications are not set up on this server yet.</Alert>}
      {config.data?.public_key && !supported() && <Alert severity="info">This browser cannot receive notifications.</Alert>}
      {config.data?.public_key && supported() && (
        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          {subscribed ? (
            <>
              <Typography variant="body2">On for this device.</Typography>
              <Button onClick={() => disable.mutate()} disabled={disable.isPending}>
                Turn off
              </Button>
            </>
          ) : (
            <Button variant="contained" onClick={() => enable.mutate()} disabled={enable.isPending || subscribed === null}>
              Turn on for this device
            </Button>
          )}
        </Stack>
      )}
      {(config.data?.public_key || config.data?.email) && (
        <Button variant="outlined" onClick={() => test.mutate()} disabled={test.isPending} sx={{ mt: 2 }}>
          Send a test
        </Button>
      )}
      {enable.isError && <Alert severity="error" sx={{ mt: 2 }}>Not turned on: {enable.error.message}</Alert>}
      {test.isSuccess && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          Sent to {test.data.push} device{test.data.push === 1 ? "" : "s"}
          {test.data.email ? " and by email" : ""}.
        </Typography>
      )}
      <ReminderSettings emailReady={config.data?.email ?? true} />
    </SettingsSection>
  );
}
