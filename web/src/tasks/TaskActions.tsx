import { Alert, Button, Snackbar } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, unwrap, type Task } from "../api/client";
import type { components } from "../api/schema";
import { queue } from "../offline/queue";
import { isTyping } from "./keys";
import { refreshTasksAndLabels, taskKeys, useSetCompleted, useSetDeleted } from "./useTasks";

/** How long the Undo button stays on screen (ORG-11). */
export const UNDO_MS = 10_000;

type Undoable = { message: string; undo: () => Promise<unknown> };

type TaskActions = {
  /** Both resolve once the task lists are up to date, even on an error (shown); true when it is done. */
  complete: (task: Task) => Promise<boolean>;
  reopen: (task: Task) => Promise<boolean>;
  /** Moves a recurring task to its next date and reopens its done sub-tasks (PLA-02). */
  completeAndReset: (task: Task) => Promise<void>;
  /** Moves the task to the trash, with Undo. */
  remove: (task: Task, onDone?: () => void) => void;
  /** Shows `message` with an Undo button (and Ctrl+Z) that runs `undo`. */
  offerUndo: (message: string, undo: () => Promise<unknown>) => void;
  /** Shows an error that has no other place to go, as when its panel is closed. */
  fail: (message: string) => void;
  /** Id of the task whose completion is on its way, if any. */
  completingId: string | null;
};

const Context = createContext<TaskActions | null>(null);

export function useTaskActions(): TaskActions {
  const actions = useContext(Context);
  if (!actions) throw new Error("useTaskActions outside TaskActionsProvider");
  return actions;
}

/**
 * Task actions with their feedback (Undo, errors). Lives above the views so that the
 * snackbar survives the list that disappears when its last task is completed.
 * The last action can be undone for 10 seconds, with the button or Ctrl+Z (ORG-11).
 */
export function TaskActionsProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const setCompleted = useSetCompleted();
  const setDeleted = useSetDeleted();
  const [last, setLastState] = useState<Undoable | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read by the Ctrl+Z listener, which outlives renders.
  const lastRef = useRef<Undoable | null>(null);
  const setLast = useCallback((action: Undoable | null) => {
    lastRef.current = action;
    setLastState(action);
  }, []);

  const runUndo = useMutation({
    mutationFn: (action: Undoable) => action.undo(),
    onError: (e) => setError(e.message),
    onSettled: () => refreshTasksAndLabels(client),
  });
  const undo = useCallback(() => {
    const action = lastRef.current;
    if (!action) return;
    setLast(null);
    runUndo.mutate(action);
  }, [runUndo, setLast]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" && !isTyping(event.target)) {
        if (!lastRef.current) return;
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const offerUndo = useCallback((message: string, action: () => Promise<unknown>) => setLast({ message, undo: action }), [setLast]);

  const complete = async (task: Task) => {
    try {
      await setCompleted.mutateAsync({ task, completed: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
    if (task.recurrence_rule) {
      // A recurring task moved to its next date: undo puts the date back.
      offerUndo(queue.isPending(task.id) ? "Task completed. Its next date comes once online" : "Task moved to its next date", () =>
        unwrap(
          api.PATCH("/api/v1/tasks/{task_id}", {
            params: { path: { task_id: task.id } },
            body: { due_date: task.due_date },
          }),
        ),
      );
    } else {
      offerUndo("Task completed", () => setCompleted.mutateAsync({ task, completed: false }));
    }
    return true;
  };
  const change = async (operations: components["schemas"]["TaskOperation"][]) => {
    try {
      return await unwrap(api.POST("/api/v1/tasks/batch", { body: { operations } }));
    } finally {
      await client.invalidateQueries({ queryKey: taskKeys.all });
    }
  };
  const completeAndReset = async (task: Task) => {
    try {
      const { undo } = await change([{ task_id: task.id, action: "complete_and_reset" }]);
      offerUndo(queue.isPending(task.id) ? "Task completed. Its next date comes once online" : "Task moved to its next date, sub-tasks reset", () => change(undo));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const reopen = async (task: Task) => {
    try {
      await setCompleted.mutateAsync({ task, completed: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
    offerUndo("Task reopened", () => setCompleted.mutateAsync({ task, completed: true }));
    return true;
  };
  const remove = (task: Task, onDone?: () => void) =>
    setDeleted.mutate(
      { task, deleted: true },
      {
        onSuccess: () => {
          offerUndo("Task moved to the trash", () => setDeleted.mutateAsync({ task, deleted: false }));
          onDone?.();
        },
        onError: (e) => setError(e.message),
      },
    );
  const completingId =
    setCompleted.isPending && setCompleted.variables.completed ? setCompleted.variables.task.id : null;

  return (
    <Context.Provider value={{ complete, reopen, completeAndReset, remove, offerUndo, fail: setError, completingId }}>
      {children}
      <Snackbar
        open={last !== null}
        autoHideDuration={UNDO_MS}
        onClose={(_, reason) => reason !== "clickaway" && setLast(null)}
        message={last?.message}
        action={
          <Button color="primary" size="small" onClick={undo}>
            Undo
          </Button>
        }
      />
      <Snackbar open={error !== null} autoHideDuration={6000} onClose={() => setError(null)}>
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      </Snackbar>
    </Context.Provider>
  );
}
