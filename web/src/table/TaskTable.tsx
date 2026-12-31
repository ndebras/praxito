import RepeatIcon from "@mui/icons-material/Repeat";
import { Box, ButtonBase, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, Typography } from "@mui/material";
import type { Project, Task } from "../api/client";
import { LONG_PRESSABLE, SELECTABLE, useLongPress, useSelectOnClick } from "../selection/selection";
import { dayLabel, deadlineState, dueLabel, isOverdue, priorityColor, plainTitle } from "../tasks/format";
import { Markdown } from "../tasks/Markdown";
import { useOpenTask } from "../tasks/TaskDetail";
import { TaskCheckbox } from "../tasks/TaskList";
import { filterTasks, type ViewOptions } from "../views/viewOptions";
import { COLUMN_LABELS, nextSort, projectName, sortRows, type Column } from "./columns";

const COLUMNS = Object.keys(COLUMN_LABELS) as Column[];
/** The names stay in place while the rest scrolls sideways. */
const NAME_CELL = { position: "sticky", left: 0, zIndex: 1, bgcolor: "background.default", width: { xs: 200, sm: "40%" }, minWidth: { xs: 200, sm: 260 }, pl: 0 } as const;
const DEADLINE_COLORS = { past: "error.main", soon: "warning.main" } as const;

function Row({ task, today, project }: { task: Task; today: string; project?: Project }) {
  const [, openTask] = useOpenTask();
  const select = useSelectOnClick(task);
  const longPress = useLongPress(task);
  const selectable = { [SELECTABLE]: task.is_completed ? undefined : task.id };
  const deadline = deadlineState(task, today);
  return (
    <TableRow hover {...longPress} sx={LONG_PRESSABLE}>
      <TableCell component="th" scope="row" sx={NAME_CELL}>
        <Box sx={{ display: "flex", alignItems: "center", "& .MuiCheckbox-root": { mt: 0 } }}>
          <TaskCheckbox task={task} />
          <ButtonBase
            {...selectable}
            onClick={(event) => select(event) || openTask(task.id)}
            aria-label={`Open ${plainTitle(task.content)}`}
            sx={{ display: "block", textAlign: "left", flexGrow: 1, borderRadius: 1 }}
          >
            <Typography variant="body2" sx={{ overflowWrap: "anywhere", ...(task.is_completed && { textDecoration: "line-through", color: "text.secondary" }) }}>
              <Markdown text={task.content} links={false} />
              <Box component="span" sx={{ ml: 1, typography: "caption", color: "text.secondary", whiteSpace: "nowrap", display: "inline-block" }}>
                {task.ref}
              </Box>
            </Typography>
            {task.parent_content && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                In {plainTitle(task.parent_content)}
              </Typography>
            )}
          </ButtonBase>
        </Box>
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap", color: isOverdue(task, today) && !task.is_completed ? "error.main" : undefined }}>
        {dueLabel(task, today)}
        {task.recurrence_rule && <RepeatIcon titleAccess="Recurring" sx={{ fontSize: 14, ml: 0.5, verticalAlign: "text-bottom" }} />}
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap", color: deadline && !task.is_completed ? DEADLINE_COLORS[deadline] : undefined }}>{task.deadline_date && dayLabel(task.deadline_date, today)}</TableCell>
      <TableCell sx={{ color: priorityColor(task.priority) }}>{task.priority < 4 && `P${task.priority}`}</TableCell>
      <TableCell sx={{ overflowWrap: "anywhere" }}>{projectName(project)}</TableCell>
      <TableCell sx={{ overflowWrap: "anywhere" }}>{task.labels.map((l) => `@${l}`).join(" ")}</TableCell>
    </TableRow>
  );
}

/**
 * Tasks as a table (VUE-02): a click on a header sorts by its column. On phones the table
 * scrolls sideways and the task names stay in place.
 */
export function TaskTable({ tasks, today, options, onChange, projects, label, empty }: { tasks: Task[]; today: string; options: ViewOptions; onChange: (change: Partial<ViewOptions>) => void; projects: Map<string, Project>; label: string; empty: string }) {
  const sort = options.tableSort;
  // A task found by several parts of a filter shows once.
  const unique = [...new Map(tasks.map((t) => [t.id, t])).values()];
  const rows = sortRows(filterTasks(unique, options), sort, projects);
  if (rows.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
        {empty}
      </Typography>
    );
  }
  return (
    <TableContainer sx={{ mr: { xs: -2, sm: 0 }, width: "auto" }}>
      <Table
        size="small"
        aria-label={label}
        sx={{ minWidth: 760, "& td": { typography: "body2" } }}
      >
        <TableHead>
          <TableRow>
            {COLUMNS.map((column) => {
              const active = sort?.by === column;
              const direction = active && sort.descending ? "desc" : "asc";
              return (
                <TableCell key={column} sx={column === "name" ? NAME_CELL : undefined} sortDirection={active ? direction : false}>
                  <TableSortLabel active={active} direction={direction} onClick={() => onChange({ tableSort: nextSort(sort, column) })}>
                    {COLUMN_LABELS[column]}
                  </TableSortLabel>
                </TableCell>
              );
            })}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((task) => (
            <Row key={task.id} task={task} today={today} project={projects.get(task.project_id)} />
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
