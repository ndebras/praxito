import ViewKanbanOutlinedIcon from "@mui/icons-material/ViewKanbanOutlined";
import ViewListIcon from "@mui/icons-material/ViewList";
import TuneIcon from "@mui/icons-material/Tune";
import { Button, FormControlLabel, IconButton, MenuItem, Popover, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Tooltip } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../api/client";
import type { ViewStyle } from "../app/projects";
import { DEFAULT_OPTIONS, GROUP_LABELS, SORT_LABELS, type GroupKey, type SortKey, type ViewOptions } from "./viewOptions";

type Field = "sort" | "group" | "filter" | "completed";

/** "View" button of a page: sort, group, filter and show completed tasks (VUE-06, VUE-07). */
export function ViewMenu({
  options,
  onChange,
  fields = ["sort", "group", "filter", "completed"],
  sorts = Object.keys(SORT_LABELS) as SortKey[],
  layout,
  onLayout,
}: {
  options: ViewOptions;
  onChange: (change: Partial<ViewOptions>) => void;
  fields?: Field[];
  sorts?: SortKey[];
  /** List or board, for the views that offer both. */
  layout?: ViewStyle;
  onLayout?: (layout: ViewStyle) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => unwrap(api.GET("/api/v1/labels")), enabled: anchor !== null });
  const changed = JSON.stringify(options) !== JSON.stringify(DEFAULT_OPTIONS);
  return (
    <>
      <Tooltip title="View options">
        <IconButton aria-label="View options" color={changed ? "primary" : "default"} onClick={(e) => setAnchor(e.currentTarget)}>
          <TuneIcon />
        </IconButton>
      </Tooltip>
      <Popover open={anchor !== null} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}>
        <Stack spacing={2} sx={{ p: 2, width: 260 }} role="group" aria-label="View options">
          {layout && (
            <ToggleButtonGroup exclusive fullWidth size="small" aria-label="Layout" value={layout} onChange={(_, value: ViewStyle | null) => value && onLayout?.(value)}>
              <ToggleButton value="list">
                <ViewListIcon fontSize="small" sx={{ mr: 0.5 }} />
                List
              </ToggleButton>
              <ToggleButton value="board">
                <ViewKanbanOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />
                Board
              </ToggleButton>
            </ToggleButtonGroup>
          )}
          {fields.includes("sort") && (
            <TextField select size="small" label="Sort by" value={options.sort} onChange={(e) => onChange({ sort: e.target.value as SortKey })}>
              {sorts.map((key) => (
                <MenuItem key={key} value={key}>
                  {SORT_LABELS[key]}
                </MenuItem>
              ))}
            </TextField>
          )}
          {fields.includes("group") && (
            <TextField select size="small" label="Group by" value={options.group} onChange={(e) => onChange({ group: e.target.value as GroupKey })}>
              {(Object.keys(GROUP_LABELS) as GroupKey[]).map((key) => (
                <MenuItem key={key} value={key}>
                  {GROUP_LABELS[key]}
                </MenuItem>
              ))}
            </TextField>
          )}
          {fields.includes("filter") && (
            <>
              <TextField
                select
                size="small"
                label="Priority"
                value={options.priority ?? ""}
                onChange={(e) => onChange({ priority: e.target.value === "" ? null : Number(e.target.value) })}
              >
                <MenuItem value="">All priorities</MenuItem>
                {[1, 2, 3, 4].map((p) => (
                  <MenuItem key={p} value={p}>
                    P{p}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select size="small" label="Label" value={options.label ?? ""} onChange={(e) => onChange({ label: e.target.value || null })}>
                <MenuItem value="">All labels</MenuItem>
                {(labels.data ?? []).map((l) => (
                  <MenuItem key={l.id} value={l.name}>
                    @{l.name}
                  </MenuItem>
                ))}
              </TextField>
            </>
          )}
          {fields.includes("completed") && (
            <FormControlLabel
              control={<Switch checked={options.showCompleted} onChange={(e) => onChange({ showCompleted: e.target.checked })} />}
              label="Show completed tasks"
            />
          )}
          <Button size="small" disabled={!changed} onClick={() => onChange(DEFAULT_OPTIONS)}>
            Reset
          </Button>
        </Stack>
      </Popover>
    </>
  );
}
