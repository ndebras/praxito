import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DateRangeIcon from "@mui/icons-material/DateRange";
import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import FilterListIcon from "@mui/icons-material/FilterList";
import InsightsIcon from "@mui/icons-material/Insights";
import HistoryIcon from "@mui/icons-material/History";
import InboxIcon from "@mui/icons-material/Inbox";
import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";
import CloudUploadIcon from "@mui/icons-material/CloudUploadOutlined";
import SearchIcon from "@mui/icons-material/Search";
import MenuIcon from "@mui/icons-material/Menu";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import TodayIcon from "@mui/icons-material/Today";
import {
  AppBar,
  Box,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Toolbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useState } from "react";
import { Outlet, useLocation, useMatch, useNavigate } from "react-router";
import type { Me, Project } from "../api/client";
import { FilterDialog } from "../filters/FilterDialog";
import { useLabels, useSavedFilters, type Label, type SavedFilter } from "../filters/filters";
import { LabelDialog } from "../filters/LabelDialog";
import { ArchivedProjects } from "../projects/ArchivedProjects";
import { projectColor } from "../projects/colors";
import { ProjectIcon } from "../projects/ProjectIcon";
import { ProjectDialog } from "../projects/ProjectDialog";
import { setProjectFolded } from "../tasks/folding";
import { isoToday } from "../tasks/format";
import { QuickAdd, type QuickAddDefaults } from "../tasks/QuickAdd";
import { BULK_BAR_HEIGHT, BulkBar } from "../selection/BulkBar";
import { SelectionProvider, useSelection } from "../selection/selection";
import { TemplatesDialog } from "../templates/TemplatesDialog";
import { DraggedTask, SIDEBAR, SIDEBAR_SCROLL } from "../tasks/sidebarDrop";
import { TaskDetail } from "../tasks/TaskDetail";
import { OfflineBanner } from "../offline/OfflineNotice";
import { useWaiting } from "../offline/queue";
import { OfflineNews } from "../offline/OfflineNews";
import { useLiveUpdates } from "../offline/useLiveUpdates";
import { NavItem } from "./NavItem";
import { projectTree, useProjects } from "./projects";
import { SidebarProjects } from "./SidebarProjects";
import { Shortcuts } from "./Shortcuts";

const DRAWER_WIDTH = 264;

const SIDEBAR_KEY = "praxis.sidebar";

/** Whether the sidebar shows on wide screens, remembered in this browser. */
function useSidebar(): [boolean, () => void] {
  const [shown, setShown] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== "hidden";
    } catch {
      return true;
    }
  });
  const toggle = () => {
    setShown(!shown);
    try {
      localStorage.setItem(SIDEBAR_KEY, shown ? "hidden" : "shown");
    } catch {
      // Private browsing: the choice lasts for the session only.
    }
  };
  return [shown, toggle];
}

function ProjectLink({ project }: { project: Project }) {
  return <NavItem to={`/projects/${project.id}`} projectId={project.id} icon={<ProjectIcon project={project} />} label={project.name} />;
}

function FilterLink({ filter }: { filter: SavedFilter }) {
  return <NavItem to={`/filters/${filter.id}`} icon={<FilterListIcon fontSize="small" sx={{ color: projectColor(filter.color) }} />} label={filter.name} />;
}

function LabelLink({ label }: { label: Label }) {
  return (
    <NavItem
      to={`/labels/${encodeURIComponent(label.name)}`}
      icon={<LabelOutlinedIcon fontSize="small" sx={{ color: projectColor(label.color) }} />}
      label={label.name}
    />
  );
}

/** Favorite projects, filters and labels, which also stay in their own group. */
function Favorites() {
  const projects = projectTree(useProjects().data ?? []).filter((p) => p.is_favorite);
  const filters = (useSavedFilters().data ?? []).filter((f) => f.is_favorite);
  const labels = (useLabels().data ?? []).filter((l) => l.is_favorite);
  if (projects.length + filters.length + labels.length === 0) return null;
  return (
    <>
      <Divider />
      <List aria-label="Favorites" subheader={<ListSubheader>Favorites</ListSubheader>}>
        {projects.map((p) => (
          <ProjectLink key={p.id} project={p} />
        ))}
        {filters.map((f) => (
          <FilterLink key={f.id} filter={f} />
        ))}
        {labels.map((l) => (
          <LabelLink key={l.id} label={l} />
        ))}
      </List>
    </>
  );
}

/** Saved filters (FIL-02), then labels (ORG-05), each opening its list of tasks. */
function FiltersAndLabels() {
  const filters = useSavedFilters();
  const labels = useLabels();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [addingLabel, setAddingLabel] = useState(false);
  return (
    <>
      <List
        subheader={
          <ListSubheader sx={{ display: "flex", alignItems: "center", pr: 1 }}>
            <Box component="span" sx={{ flexGrow: 1 }}>
              Filters
            </Box>
            <IconButton size="small" edge="end" aria-label="Add filter" onClick={() => setAdding(true)}>
              <AddIcon fontSize="small" />
            </IconButton>
          </ListSubheader>
        }
      >
        {(filters.data ?? []).map((filter) => (
          <FilterLink key={filter.id} filter={filter} />
        ))}
        {filters.isSuccess && filters.data.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
            No filter yet.
          </Typography>
        )}
      </List>
      <List
        subheader={
          <ListSubheader sx={{ display: "flex", alignItems: "center", pr: 1 }}>
            <Box component="span" sx={{ flexGrow: 1 }}>
              Labels
            </Box>
            <IconButton size="small" edge="end" aria-label="Add label" onClick={() => setAddingLabel(true)}>
              <AddIcon fontSize="small" />
            </IconButton>
          </ListSubheader>
        }
      >
        {(labels.data ?? []).map((label) => (
          <LabelLink key={label.id} label={label} />
        ))}
        {labels.isSuccess && labels.data.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
            No label yet.
          </Typography>
        )}
      </List>
      <FilterDialog open={adding} onClose={() => setAdding(false)} onSaved={(f) => navigate(`/filters/${f.id}`)} />
      <LabelDialog open={addingLabel} onClose={() => setAddingLabel(false)} onSaved={(l) => navigate(`/labels/${encodeURIComponent(l.name)}`)} />
    </>
  );
}

function Sidebar() {
  const projects = useProjects();
  const tree = projectTree(projects.data ?? []);
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [archived, setArchived] = useState(false);
  const [templates, setTemplates] = useState(false);
  const waiting = useWaiting().length;
  return (
    <Box component="nav" aria-label="Main" {...{ [SIDEBAR]: "" }} sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minHeight: 0 }}>
      {/* Settings stay in sight below what scrolls. */}
      <Box {...{ [SIDEBAR_SCROLL]: "" }} sx={{ flexGrow: 1, overflowY: "auto" }}>
      <List>
        <NavItem to="/inbox" projectId={projects.data?.find((p) => p.is_inbox)?.id} icon={<InboxIcon color="primary" />} label="Inbox" />
        {waiting > 0 && <NavItem to="/waiting" icon={<CloudUploadIcon color="warning" />} label={`Waiting (${waiting})`} />}
        <NavItem to="/today" icon={<TodayIcon color="success" />} label="Today" />
        <NavItem to="/upcoming" icon={<DateRangeIcon color="secondary" />} label="Upcoming" />
        <NavItem to="/calendar" icon={<CalendarMonthIcon color="info" />} label="Calendar" />
        <NavItem to="/search" icon={<SearchIcon />} label="Search" />
      </List>
      <Favorites />
      <Divider />
      <FiltersAndLabels />
      <Divider />
      <List
        subheader={
          <ListSubheader sx={{ display: "flex", alignItems: "center", pr: 1 }}>
            <Box component="span" sx={{ flexGrow: 1 }}>
              Projects
            </Box>
            <IconButton size="small" edge="end" aria-label="Add project" onClick={() => setAdding(true)}>
              <AddIcon fontSize="small" />
            </IconButton>
          </ListSubheader>
        }
      >
        {projects.isError && (
          <Typography role="alert" color="error" variant="body2" sx={{ px: 2 }}>
            Could not load projects.
          </Typography>
        )}
        <SidebarProjects tree={tree} />
        {projects.isSuccess && tree.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
            No project yet.
          </Typography>
        )}
        <ListItemButton onClick={() => setTemplates(true)} sx={{ pl: 2 }}>
          <ListItemIcon sx={{ minWidth: 36 }}>
            <ContentCopyIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Templates" slotProps={{ primary: { variant: "body2", color: "text.secondary" } }} />
        </ListItemButton>
        <NavItem to="/trash" icon={<DeleteOutlinedIcon fontSize="small" />} label="Trash" />
        <ListItemButton onClick={() => setArchived(true)} sx={{ pl: 2 }}>
          <ListItemIcon sx={{ minWidth: 36 }}>
            <ArchiveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Archived projects" slotProps={{ primary: { variant: "body2", color: "text.secondary" } }} />
        </ListItemButton>
      </List>
      <Divider />
      <List>
        <NavItem to="/productivity" icon={<InsightsIcon fontSize="small" />} label="Productivity" />
        <NavItem to="/activity" icon={<HistoryIcon fontSize="small" />} label="Activity" />
      </List>
      </Box>
      <Divider />
      <List disablePadding>
        <NavItem to="/settings" icon={<SettingsOutlinedIcon fontSize="small" />} label="Settings" />
      </List>
      <ProjectDialog
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={(p) => {
          if (p.parent_id) setProjectFolded(p.parent_id, false);
          navigate(`/projects/${p.id}`);
        }}
      />
      <TemplatesDialog open={templates} onClose={() => setTemplates(false)} onCreated={(p) => navigate(`/projects/${p.id}`)} />
      <ArchivedProjects open={archived} onClose={() => setArchived(false)} />
    </Box>
  );
}

/** Lets the page scroll past the bar of bulk actions. */
function BulkBarSpace() {
  return useSelection().active ? <Box sx={{ height: BULK_BAR_HEIGHT }} /> : null;
}

export function Layout({ me }: { me: Me }) {
  useLiveUpdates(me.id, me.timezone);
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));
  const [open, setOpen] = useState(false);
  const [shown, toggleSidebar] = useSidebar();
  const location = useLocation();
  // Close the mobile drawer after navigation.
  const [path, setPath] = useState(location.pathname);
  if (path !== location.pathname) {
    setPath(location.pathname);
    setOpen(false);
  }

  // A task added from a project page goes to that project; from Today, it is due today.
  const projectMatch = useMatch("/projects/:projectId");
  const projects = useProjects();
  const openProject = projects.data?.find((p) => p.id === projectMatch?.params.projectId);
  const defaults: QuickAddDefaults = openProject
    ? { projectId: openProject.id, projectName: openProject.name }
    : location.pathname === "/today"
      ? { dueDate: isoToday(me.timezone) }
      : {};

  return (
    <Box sx={{ display: "flex", minHeight: "100dvh" }}>
      <AppBar position="fixed" color="default" elevation={0} sx={{ zIndex: (t) => t.zIndex.drawer + 1, borderBottom: 1, borderColor: "divider" }}>
        <Toolbar>
          <IconButton
            edge="start"
            aria-label={!wide ? "Open menu" : shown ? "Hide the sidebar" : "Show the sidebar"}
            aria-expanded={wide ? shown : open}
            onClick={wide ? toggleSidebar : () => setOpen(true)}
            sx={{ mr: 1 }}
          >
            <MenuIcon />
          </IconButton>
          <Box component="img" src="/icon.svg" alt="" sx={{ width: 28, height: 28, mr: 1, flexShrink: 0 }} />
          <Typography variant="h6" component="div" noWrap sx={{ flexGrow: 1 }}>
            Praxito ToDo List
          </Typography>
          <QuickAdd timezone={me.timezone} compact={!wide} defaults={defaults} />
        </Toolbar>
      </AppBar>
      <Drawer
        variant={wide ? "persistent" : "temporary"}
        open={wide ? shown : open}
        onClose={() => setOpen(false)}
        sx={{ width: wide && shown ? DRAWER_WIDTH : 0, flexShrink: 0, "& .MuiDrawer-paper": { width: DRAWER_WIDTH, boxSizing: "border-box" } }}
      >
        <Toolbar />
        <Sidebar />
      </Drawer>
      <Box component="main" sx={{ flexGrow: 1, minWidth: 0, p: { xs: 2, sm: 3 } }}>
        <Toolbar />
        <OfflineBanner />
        <OfflineNews />
        <SelectionProvider>
          <Outlet />
          <BulkBarSpace />
          <BulkBar today={isoToday(me.timezone)} />
        </SelectionProvider>
        <TaskDetail />
      </Box>
      <DraggedTask />
      <Shortcuts />
    </Box>
  );
}
