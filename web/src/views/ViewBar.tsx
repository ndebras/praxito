import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import ViewKanbanOutlinedIcon from "@mui/icons-material/ViewKanbanOutlined";
import TableRowsOutlinedIcon from "@mui/icons-material/TableRowsOutlined";
import ViewListIcon from "@mui/icons-material/ViewList";
import { Button, FormControlLabel, MenuItem, Select, Stack, Switch, ToggleButton, ToggleButtonGroup } from "@mui/material";
import type { ReactNode } from "react";
import type { ViewStyle } from "../app/projects";
import { useLabels } from "../filters/filters";
import { SelectButton } from "../selection/selection";
import { BOARD_LABELS, COLOR_LABELS, DEFAULT_OPTIONS, GROUP_LABELS, SORT_LABELS, type BoardKey, type ColorKey, type GroupKey, type SortKey, type ViewOptions } from "./viewOptions";

export type Field = "sort" | "group" | "filter" | "completed" | "color";

/** The options each field sets. */
const KEYS = { sort: ["sort"], group: ["group"], filter: ["priority", "label"], completed: ["showCompleted"], color: ["color"] } as const;

/** A select without a frame: "Sort: Manual", in color when it changes what the view shows. */
function Choice({ name, prefix, value, active, onChange, children }: { name: string; prefix?: string; value: string; active: boolean; onChange: (value: string) => void; children: { value: string; label: string }[] }) {
  const label = children.find((c) => c.value === value)?.label ?? value;
  return (
    <Select
      variant="standard"
      disableUnderline
      displayEmpty
      value={value}
      onChange={(e) => onChange(e.target.value)}
      inputProps={{ "aria-label": name }}
      renderValue={(): ReactNode => (prefix ? `${prefix}: ${label}` : label)}
      sx={{
        flexShrink: 0,
        fontSize: 14,
        borderRadius: 1,
        color: active ? "primary.main" : "text.secondary",
        fontWeight: active ? 600 : 400,
        "& .MuiSelect-select": { py: 0.75, pl: 1 },
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      {children.map((c) => (
        <MenuItem key={c.value} value={c.value}>
          {c.label}
        </MenuItem>
      ))}
    </Select>
  );
}

const choices = (labels: Record<string, string>, keys = Object.keys(labels)) => keys.map((value) => ({ value, label: labels[value] }));

/**
 * The options of a view, always visible under its title: list, board, table or calendar, sort, group,
 * filter, completed tasks (VUE-06, VUE-07). One line, which scrolls sideways on phones.
 */
export function ViewBar({
  options,
  onChange,
  fields = ["sort", "completed", "group", "filter"],
  layout,
  onLayout,
  calendar = false,
  board,
}: {
  options: ViewOptions;
  onChange: (change: Partial<ViewOptions>) => void;
  fields?: Field[];
  /** The layout shown, for the views that let choose one. */
  layout?: ViewStyle;
  onLayout?: (layout: ViewStyle) => void;
  /** Whether the calendar is one of the layouts. */
  calendar?: boolean;
  /** The columns of the board, for the views that let choose them. */
  board?: BoardKey;
}) {
  const labels = [...new Set([...(useLabels().data ?? []).map((l) => l.name), ...(options.label ? [options.label] : [])])];
  const keys = fields.flatMap((field): readonly (keyof ViewOptions)[] => KEYS[field]);
  const changed = keys.filter((key) => options[key] !== DEFAULT_OPTIONS[key]);
  return (
    <Stack
      direction="row"
      role="group"
      aria-label="View options"
      sx={{
        alignItems: "center",
        gap: 1,
        height: 40,
        mb: 1.5,
        overflowX: "auto",
        scrollbarWidth: "none",
        // Up to the edge of the window: a cut option shows that there are more.
        mr: { xs: -2, sm: -3 },
        pr: { xs: 2, sm: 3 },
      }}
    >
      {onLayout && (
      <ToggleButtonGroup exclusive size="small" aria-label="Layout" value={layout} onChange={(_, value: ViewStyle | null) => value && onLayout(value)} sx={{ flexShrink: 0, "& .MuiToggleButton-root": { py: 0.5, textTransform: "none" } }}>
        <ToggleButton value="list">
          <ViewListIcon fontSize="small" sx={{ mr: 0.5 }} />
          List
        </ToggleButton>
        <ToggleButton value="board">
          <ViewKanbanOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />
          Board
        </ToggleButton>
        <ToggleButton value="table">
          <TableRowsOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />
          Table
        </ToggleButton>
        {calendar && (
          <ToggleButton value="calendar">
            <CalendarMonthIcon fontSize="small" sx={{ mr: 0.5 }} />
            Calendar
          </ToggleButton>
        )}
      </ToggleButtonGroup>
      )}
      {layout === "board" && board && (
        <Choice name="Columns" prefix="Columns" value={board} active={false} onChange={(value) => onChange({ board: value as BoardKey, hidden: [] })}>
          {choices(BOARD_LABELS)}
        </Choice>
      )}
      {fields.includes("sort") && (
        <Choice name="Sort by" prefix="Sort" value={options.sort} active={options.sort !== "manual"} onChange={(value) => onChange({ sort: value as SortKey })}>
          {choices(SORT_LABELS)}
        </Choice>
      )}
      {fields.includes("completed") && (
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={options.showCompleted}
              onChange={(e) => onChange({ showCompleted: e.target.checked })}
              slotProps={{ input: { "aria-label": "Show completed tasks" } }}
            />
          }
          label="Show completed"
          sx={{ flexShrink: 0, mx: 0.5, color: "text.secondary", "& .MuiFormControlLabel-label": { fontSize: 14, whiteSpace: "nowrap", ml: 0.5 } }}
        />
      )}
      {fields.includes("group") && (
        <Choice name="Group by" prefix="Group" value={options.group} active={options.group !== "none"} onChange={(value) => onChange({ group: value as GroupKey })}>
          {choices(GROUP_LABELS)}
        </Choice>
      )}
      {fields.includes("filter") && (
        <>
          <Choice name="Priority" value={String(options.priority ?? "")} active={options.priority !== null} onChange={(value) => onChange({ priority: value ? Number(value) : null })}>
            {[{ value: "", label: "All priorities" }, ...["1", "2", "3", "4"].map((p) => ({ value: p, label: `P${p}` }))]}
          </Choice>
          <Choice name="Label" value={options.label ?? ""} active={options.label !== null} onChange={(value) => onChange({ label: value || null })}>
            {[{ value: "", label: "All labels" }, ...labels.map((l) => ({ value: l, label: `@${l}` }))]}
          </Choice>
        </>
      )}
      {fields.includes("color") && (
        <Choice name="Color by" prefix="Color" value={options.color} active={options.color !== "priority"} onChange={(value) => onChange({ color: value as ColorKey })}>
          {choices(COLOR_LABELS)}
        </Choice>
      )}
      {/* The blocks of a calendar cannot be selected. */}
      {layout !== undefined && layout !== "calendar" && <SelectButton />}
      {changed.length > 0 && (
        <Button size="small" sx={{ flexShrink: 0 }} onClick={() => onChange(Object.fromEntries(changed.map((key) => [key, DEFAULT_OPTIONS[key]])))}>
          Reset
        </Button>
      )}
    </Stack>
  );
}
