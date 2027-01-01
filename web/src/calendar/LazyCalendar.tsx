import { Box, CircularProgress } from "@mui/material";
import { NeedsNetwork } from "../offline/OfflineNotice";
import { lazy, Suspense, type ComponentProps } from "react";

const TaskCalendar = lazy(() => import("./TaskCalendar"));

/** The calendar, whose library loads only when one is shown. */
export function LazyCalendar(props: ComponentProps<typeof TaskCalendar>) {
  return (
    <NeedsNetwork what="The calendar needs">
    <Suspense
      fallback={
        <Box sx={{ display: "grid", placeItems: "center", py: 6 }}>
          <CircularProgress aria-label="Loading the calendar" />
        </Box>
      }
    >
      <TaskCalendar {...props} />
    </Suspense>
    </NeedsNetwork>
  );
}
