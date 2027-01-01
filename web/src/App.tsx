import { Alert, Box, CircularProgress, CssBaseline } from "@mui/material";
import { ThemeProvider } from "@mui/material/styles";
import { QueryClient, QueryClientProvider, useIsFetching } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { ActivityPage } from "./activity/ActivityPage";
import { ProductivityPage } from "./productivity/ProductivityPage";
import { Layout } from "./app/Layout";
import { FilterPage, LabelPage, SearchPage } from "./filters/FilterPages";
import { SignIn } from "./app/SignIn";
import { bootStep } from "./app/boot";
import { useMe } from "./app/session";
import { theme } from "./app/theme";
import { WaitingPage } from "./offline/WaitingPage";
import { NeedsNetwork } from "./offline/OfflineNotice";
import { OfflineError } from "./offline/network";
import { TaskActionsProvider } from "./tasks/TaskActions";
import { CalendarPage, InboxPage, ProjectPage, TodayPage, UpcomingPage } from "./views/pages";
import { SettingsPage } from "./settings/SettingsPage";
import { TrashPage } from "./views/TrashPage";

/** Moves the startup screen on: session checked, then the first view's data loaded. */
function useBootProgress(signedIn: boolean | null) {
  const fetching = useIsFetching();
  const sawFetching = useRef(false);
  useEffect(() => {
    if (signedIn === null) return;
    if (!signedIn) return bootStep("ready");
    bootStep("session");
    if (fetching > 0) sawFetching.current = true;
    else if (sawFetching.current) {
      bootStep("data");
      bootStep("ready");
    }
  }, [signedIn, fetching]);
  useEffect(() => {
    if (!signedIn) return;
    const fallback = setTimeout(() => sawFetching.current || bootStep("ready"), 3000); // a view without data
    return () => clearTimeout(fallback);
  }, [signedIn]);
}

export function AppRoutes() {
  const me = useMe();
  useBootProgress(me.isPending ? null : me.isSuccess && me.data !== null);
  if (me.isPending) {
    return (
      <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
        <CircularProgress aria-label="Loading" />
      </Box>
    );
  }
  if (me.isError) {
    return (
      <Alert severity="error" sx={{ m: 2 }}>
        Praxito is unreachable. Check your connection and reload the page.
      </Alert>
    );
  }
  if (!me.data) return <SignIn />;
  return (
    <Routes>
      <Route element={<Layout me={me.data} />}>
        <Route index element={<Navigate to="/today" replace />} />
        <Route path="inbox" element={<InboxPage />} />
        <Route path="today" element={<TodayPage />} />
        <Route path="upcoming" element={<UpcomingPage />} />
        <Route path="calendar" element={<NeedsNetwork what="The calendar needs"><CalendarPage /></NeedsNetwork>} />
        <Route path="projects/:projectId" element={<ProjectPage />} />
        <Route path="filters/:filterId" element={<FilterPage />} />
        <Route path="labels/:labelName" element={<LabelPage />} />
        <Route path="waiting" element={<WaitingPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="productivity" element={<NeedsNetwork what="Productivity needs"><ProductivityPage /></NeedsNetwork>} />
        <Route path="activity" element={<NeedsNetwork what="Activity needs"><ActivityPage /></NeedsNetwork>} />
        <Route path="settings" element={<SettingsPage />} />
        {/* Quick add takes what is shared, then leaves this address. */}
        <Route path="add" element={null} />
        <Route path="trash" element={<NeedsNetwork what="The trash needs"><TrashPage /></NeedsNetwork>} />
        <Route path="*" element={<Navigate to="/today" replace />} />
      </Route>
    </Routes>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: {
        queries: {
          // The app itself tells whether the server answers, and the device answers in its place.
          networkMode: "always",
          retry: (failures, error) => failures < 1 && !(error instanceof OfflineError),
          refetchOnWindowFocus: true,
        },
        mutations: { networkMode: "always" },
      } }),
  );
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider theme={theme} defaultMode="system" noSsr>
        <CssBaseline enableColorScheme />
        <TaskActionsProvider>{children}</TaskActionsProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export function App() {
  return (
    <Providers>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  );
}
