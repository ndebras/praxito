import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import EventIcon from "@mui/icons-material/Event";
import FlagOutlinedIcon from "@mui/icons-material/FlagOutlined";
import LocalOfferOutlinedIcon from "@mui/icons-material/LocalOfferOutlined";
import PriorityHighIcon from "@mui/icons-material/PriorityHigh";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  IconButton,
  ListItemText,
  MenuItem,
  MenuList,
  Paper,
  Popover,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { projectTree, useProjects } from "../app/projects";
import { useLabels } from "../filters/filters";
import { priorityColor, quickDates, shortDay } from "../tasks/format";
import { useTaskActions } from "../tasks/TaskActions";
import { taskKeys } from "../tasks/useTasks";
import { useSelection } from "./selection";

type Operation = components["schemas"]["TaskOperation"];
type Change = Omit<Operation, "task_id" | "action" | "changes"> & { action?: Operation["action"]; changes?: Record<string, unknown> };

const send = (operations: Operation[]) => unwrap(api.POST("/api/v1/tasks/batch", { body: { operations } }));
const count = (n: number) => `${n} task${n === 1 ? "" : "s"}`;

/** Room to leave at the bottom of the page for the bar. */
export const BULK_BAR_HEIGHT = 72;

function Action({
  label,
  icon,
  disabled,
  onClick,
  children,
}: {
  label: string;
  icon: ReactNode;
  disabled: boolean;
  onClick?: () => void;
  children?: (close: () => void) => ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <Tooltip title={label}>
        {/* A disabled button gives no event to its tooltip. */}
        <span>
          <IconButton
            aria-label={label}
            aria-haspopup={children ? "true" : undefined}
            disabled={disabled}
            onClick={(e) => (children ? setAnchor(e.currentTarget) : onClick?.())}
          >
            {icon}
          </IconButton>
        </span>
      </Tooltip>
      {children && (
        <Popover
          open={anchor !== null}
          anchorEl={anchor}
          onClose={close}
          anchorOrigin={{ vertical: "top", horizontal: "center" }}
          transformOrigin={{ vertical: "bottom", horizontal: "center" }}
        >
          <Box role="group" aria-label={label} sx={{ py: 1, minWidth: 200, maxHeight: 400 }}>
            {children(close)}
          </Box>
        </Popover>
      )}
    </>
  );
}

function DateChoices({ today, none, label, onChoose }: { today: string; none: string; label: string; onChoose: (date: string | null) => void }) {
  const [date, setDate] = useState("");
  return (
    <>
      <MenuList autoFocusItem disablePadding>
        {quickDates(today).map((quick) => (
          <MenuItem key={quick.label} onClick={() => onChoose(quick.date)}>
            <ListItemText primary={quick.label} secondary={shortDay(quick.date)} />
          </MenuItem>
        ))}
        <MenuItem onClick={() => onChoose(null)}>{none}</MenuItem>
      </MenuList>
      <Stack direction="row" spacing={1} sx={{ px: 2, py: 1 }}>
        <TextField type="date" size="small" label={label} value={date} onChange={(e) => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Button disabled={!date} onClick={() => onChoose(date)}>
          Set
        </Button>
      </Stack>
    </>
  );
}

function LabelChoices({ onApply }: { onApply: (add: string[], remove: string[]) => void }) {
  const names = (useLabels().data ?? []).map((l) => l.name);
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const clean = (values: string[]) => values.map((v) => v.trim().replace(/^@/, "")).filter(Boolean);
  return (
    <Stack spacing={2} sx={{ p: 2, width: 280 }}>
      <Autocomplete
        multiple
        freeSolo
        autoSelect
        size="small"
        options={names}
        value={add}
        onChange={(_, value) => setAdd(clean(value))}
        renderInput={(params) => <TextField {...params} label="Add labels" />}
      />
      <Autocomplete
        multiple
        size="small"
        options={names}
        value={remove}
        onChange={(_, value) => setRemove(value)}
        renderInput={(params) => <TextField {...params} label="Remove labels" />}
      />
      <Button variant="contained" disabled={add.length + remove.length === 0} onClick={() => onApply(add, remove)}>
        Apply
      </Button>
    </Stack>
  );
}

/** Actions on the selected tasks, at the bottom of the window (ORG-10). */
export function BulkBar({ today }: { today: string }) {
  const { active, ids, stop, selectAll } = useSelection();
  const client = useQueryClient();
  const { offerUndo } = useTaskActions();
  const projects = useProjects().data ?? [];
  const inbox = projects.find((p) => p.is_inbox);
  const run = useMutation({
    mutationFn: ({ change }: { change: Change; done: string }) => send([...ids].map((id) => ({ action: "update", ...change, task_id: id }) as Operation)),
    onSuccess: ({ undo }, { done }) => {
      if (undo.length > 0) offerUndo(`${count(ids.size)} ${done}`, () => send(undo));
      stop();
    },
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: taskKeys.all }), client.invalidateQueries({ queryKey: ["labels"] })]),
  });
  if (!active) return null;
  const disabled = ids.size === 0 || run.isPending;
  const update = (changes: Record<string, unknown>) => run.mutate({ change: { changes }, done: "updated" });

  return (
    <Paper
      elevation={8}
      role="toolbar"
      aria-label="Bulk actions"
      sx={{
        position: "fixed",
        bottom: "max(8px, env(safe-area-inset-bottom))",
        left: { xs: 8, md: "calc(50% + 130px)" },
        right: { xs: 8, md: "auto" },
        transform: { md: "translateX(-50%)" },
        zIndex: "appBar",
        borderRadius: 3,
        px: 1,
      }}
    >
      {run.isError && (
        <Alert severity="error" onClose={() => run.reset()}>
          Nothing changed: {run.error.message}
        </Alert>
      )}
      <Stack direction="row" sx={{ alignItems: "center", height: 52, overflowX: "auto", scrollbarWidth: "none" }}>
        <IconButton aria-label="Stop selecting" sx={{ p: { xs: 0.75, sm: 1 } }} onClick={stop}>
          <CloseIcon />
        </IconButton>
        <Typography role="status" aria-label={`${count(ids.size)} selected`} sx={{ fontWeight: 600, px: 0.5, minWidth: 24, textAlign: "center" }}>
          {ids.size}
        </Typography>
        <Button size="small" onClick={selectAll} sx={{ flexShrink: 0, mr: 0.5 }}>
          All
        </Button>
        <Action label="Date" icon={<EventIcon />} disabled={disabled}>
          {(close) => (
            <DateChoices
              today={today}
              label="Date"
              none="No date"
              onChoose={(date) => {
                close();
                update(date ? { due_date: date } : { due_date: null, due_time: null, recurrence_rule: null });
              }}
            />
          )}
        </Action>
        <Action label="Deadline" icon={<FlagOutlinedIcon />} disabled={disabled}>
          {(close) => (
            <DateChoices
              today={today}
              label="Deadline"
              none="No deadline"
              onChoose={(date) => {
                close();
                update({ deadline_date: date });
              }}
            />
          )}
        </Action>
        <Action label="Priority" icon={<PriorityHighIcon />} disabled={disabled}>
          {(close) => (
            <MenuList autoFocusItem disablePadding>
              {[1, 2, 3, 4].map((priority) => (
                <MenuItem
                  key={priority}
                  sx={{ color: priorityColor(priority) }}
                  onClick={() => {
                    close();
                    update({ priority });
                  }}
                >
                  P{priority}
                </MenuItem>
              ))}
            </MenuList>
          )}
        </Action>
        <Action label="Move to project" icon={<DriveFileMoveOutlinedIcon />} disabled={disabled}>
          {(close) => (
            <MenuList autoFocusItem disablePadding>
              {[...(inbox ? [{ ...inbox, name: "Inbox", depth: 0 }] : []), ...projectTree(projects)].map((project) => (
                <MenuItem
                  key={project.id}
                  sx={{ pl: 2 + project.depth * 2 }}
                  onClick={() => {
                    close();
                    update({ project_id: project.id });
                  }}
                >
                  {project.name}
                </MenuItem>
              ))}
            </MenuList>
          )}
        </Action>
        <Action label="Labels" icon={<LocalOfferOutlinedIcon />} disabled={disabled}>
          {(close) => (
            <LabelChoices
              onApply={(add_labels, remove_labels) => {
                close();
                run.mutate({ change: { add_labels, remove_labels }, done: "updated" });
              }}
            />
          )}
        </Action>
        <Action
          label="Complete"
          icon={<CheckCircleOutlineIcon />}
          disabled={disabled}
          onClick={() => run.mutate({ change: { action: "complete" }, done: "completed" })}
        />
        <Action
          label="Delete"
          icon={<DeleteOutlineIcon />}
          disabled={disabled}
          onClick={() => run.mutate({ change: { action: "delete" }, done: "moved to the trash" })}
        />
      </Stack>
    </Paper>
  );
}
