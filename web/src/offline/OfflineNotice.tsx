import CloudOffIcon from "@mui/icons-material/CloudOffOutlined";
import { Alert, Box, Link, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";
import { useMe } from "../app/session";
import { dayLabel, isoToday, localMoment } from "../tasks/format";
import { copy } from "./copy";
import { useOffline } from "./network";
import { usePendingCount, useWaiting } from "./queue";

/** "14:32", or "Yesterday 14:32": when the device last heard from the server. */
export function useAsOf(at: number | undefined): string {
  const timezone = useMe().data?.timezone ?? "Europe/Brussels";
  if (at === undefined) return "";
  const { day, time } = localMoment(new Date(at).toISOString(), timezone);
  const today = isoToday(timezone);
  return day === today ? time : `${dayLabel(day, today)} ${time}`;
}

/** Above every page while the server does not answer. */
export function OfflineBanner() {
  const offline = useOffline();
  const asOf = useAsOf(copy.meta?.syncedAt);
  const waiting = usePendingCount();
  const sentences = useWaiting().length;
  if (!offline) return null;
  return (
    <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2, px: 1.5, py: 0.5, borderRadius: 1, bgcolor: "action.hover", color: "text.secondary" }}>
      <CloudOffIcon fontSize="small" />
      <Typography variant="body2">
        Offline. Tasks as of {asOf}.{waiting > 0 && ` ${waiting} change${waiting === 1 ? "" : "s"} to send.`}
        {sentences > 0 && (
          <>
            {" "}
            <Link component={RouterLink} to="/waiting" color="inherit">
              {sentences} to add
            </Link>
            .
          </>
        )}
      </Typography>
    </Box>
  );
}

/** What the device cannot show by itself: says so in its place while offline. */
export function NeedsNetwork({ what, children }: { what: string; children: ReactNode }) {
  if (!useOffline()) return <>{children}</>;
  return (
    <Alert severity="info" sx={{ my: 1 }}>
      You are offline. {what} the network.
    </Alert>
  );
}
