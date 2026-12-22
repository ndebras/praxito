import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { localMoment } from "../activity/ActivityPage";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { dayLabel, isoToday } from "../tasks/format";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { MarkdownView } from "../markdown/MarkdownView";
import { useTaskActions } from "../tasks/TaskActions";
import { taskKeys } from "../tasks/useTasks";
import { type Attachment, FileList, FilePicker, useFiles } from "./attachments";

type Comment = components["schemas"]["CommentOut"];
/** What a comment form sends. */
type Draft = { content: string; attachment_ids: string[] };
/** What the comments are on. */
export type CommentTarget = { taskId: string } | { projectId: string };

const keyOf = (on: CommentTarget) => ("taskId" in on ? [...taskKeys.all, "comments", on.taskId] : ["comments", on.projectId]);

export function useComments(on: CommentTarget) {
  return useQuery({
    queryKey: keyOf(on),
    queryFn: () =>
      unwrap(
        "taskId" in on
          ? api.GET("/api/v1/tasks/{task_id}/comments", { params: { path: { task_id: on.taskId } } })
          : api.GET("/api/v1/projects/{project_id}/comments", { params: { path: { project_id: on.projectId } } }),
      ),
  });
}

const NO_FILES: Attachment[] = [];

/** A text box to write a comment, with files; Ctrl+Enter sends it. What was not sent when
 * its panel closes goes to `onLeave`, so that nothing is lost without a word. */
function CommentForm({ initial = "", initialFiles = NO_FILES, label, submit, onSubmit, onLeave, onCancel }: { initial?: string; initialFiles?: Attachment[]; label: string; submit: string; onSubmit: (draft: Draft) => Promise<unknown>; onLeave: (draft: Draft) => Promise<unknown>; onCancel?: () => void }) {
  const [text, setText] = useState(initial);
  const files = useFiles(initialFiles);
  const save = useMutation({
    mutationFn: () => onSubmit({ content: text.trim(), attachment_ids: files.files.map((f) => f.id) }),
    onSuccess: () => (setText(initial), files.reset()),
  });
  // Sent, on its way or given up: there is nothing left to keep.
  const done = useRef(false);
  const leave = useRef({ text, initial, files, onLeave, sending: false });
  useEffect(() => {
    leave.current = { text, initial, files, onLeave, sending: save.isPending };
  });
  const unsent = () => {
    const now = leave.current;
    return !done.current && !now.sending && (now.text.trim() !== now.initial.trim() || now.files.changed());
  };
  const check = useRef(unsent);
  useEffect(() => {
    const isUnsent = check.current;
    const warn = (event: BeforeUnloadEvent) => isUnsent() && event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (!isUnsent()) return;
      const { text: written, files: chosen, onLeave: keep } = leave.current;
      void chosen.settled().then((all) => {
        if (written.trim() || all.length > 0) return keep({ content: written.trim(), attachment_ids: all.map((f) => f.id) });
      });
    };
  }, []);
  const ready = (text.trim() !== "" || files.files.length > 0) && files.pending === 0 && !save.isPending;
  return (
    <Stack component="form" spacing={1} onSubmit={(e) => (e.preventDefault(), ready && save.mutate())}>
      <MarkdownEditor label={label} value={text} onChange={setText} onSubmit={() => ready && save.mutate()} onFiles={(pasted) => void files.add(pasted)} autoFocus={onCancel !== undefined} minHeight={40} />
      <FilePicker state={files} />
      {save.isError && <Alert severity="error">Not saved: {save.error.message}</Alert>}
      <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
        {onCancel && (
          <Button size="small" color="inherit" onClick={() => ((done.current = true), onCancel())}>
            Cancel
          </Button>
        )}
        <Button size="small" type="submit" variant="outlined" disabled={!ready}>
          {submit}
        </Button>
      </Stack>
    </Stack>
  );
}

function CommentItem({ comment, when, onEdit, onLeave, onDelete }: { comment: Comment; when: string; onEdit: (draft: Draft) => Promise<unknown>; onLeave: (draft: Draft) => Promise<unknown>; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li>
        <CommentForm initial={comment.content} initialFiles={comment.attachments} label="Edit comment" submit="Save" onCancel={() => setEditing(false)} onSubmit={(draft) => onEdit(draft).then(() => setEditing(false))} onLeave={onLeave} />
      </li>
    );
  }
  return (
    <Box component="li" sx={{ bgcolor: "action.hover", borderRadius: 1, pl: 1.5, pr: 0.5, pb: 1 }}>
      <Stack direction="row" sx={{ alignItems: "center" }}>
        <Typography variant="caption" color="text.secondary" sx={{ flexGrow: 1 }}>
          {when}
        </Typography>
        <IconButton size="small" aria-label="Edit comment" onClick={() => setEditing(true)}>
          <EditOutlinedIcon sx={{ fontSize: 16 }} />
        </IconButton>
        <IconButton size="small" aria-label="Delete comment" onClick={onDelete}>
          <DeleteOutlineIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Stack>
      <Typography variant="body2" component="div" sx={{ pr: 1 }}>
        <MarkdownView text={comment.content} onChange={(content) => void onEdit({ content, attachment_ids: comment.attachments.map((f) => f.id) })} />
      </Typography>
      <FileList files={comment.attachments} />
    </Box>
  );
}

/** Comments of a task or a project (ORG-08): read, write, edit, delete with Undo. */
export function Comments({ on }: { on: CommentTarget }) {
  const client = useQueryClient();
  const timezone = useMe().data?.timezone ?? "Europe/Brussels";
  const today = isoToday(timezone);
  const { offerUndo, fail } = useTaskActions();
  const list = useComments(on);
  // A task's list row shows its number of comments.
  const refresh = () => client.invalidateQueries({ queryKey: "taskId" in on ? taskKeys.all : keyOf(on) });
  const byId = (id: string) => ({ params: { path: { comment_id: id } } });
  const add = async (body: Draft) => {
    const added = await unwrap(
      "taskId" in on
        ? api.POST("/api/v1/tasks/{task_id}/comments", { params: { path: { task_id: on.taskId } }, body })
        : api.POST("/api/v1/projects/{project_id}/comments", { params: { path: { project_id: on.projectId } }, body }),
    );
    await refresh();
    return added;
  };
  const edit = async (id: string, body: Draft) => {
    await unwrap(api.PATCH("/api/v1/comments/{comment_id}", { ...byId(id), body }));
    await refresh();
  };
  const remove = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/api/v1/comments/{comment_id}", byId(id))),
    onSuccess: (_, id) =>
      offerUndo("Comment deleted", async () => {
        await unwrap(api.POST("/api/v1/comments/{comment_id}/restore", byId(id)));
        await refresh();
      }),
    onSettled: refresh,
  });
  /** Keeps what was written when the panel closes, with Undo. */
  const keep = (sending: Promise<unknown>, message: string, undo: () => Promise<unknown>) =>
    sending.then(() => offerUndo(message, () => undo().then(refresh))).catch((e: Error) => fail(`Comment not kept: ${e.message}`));
  const addOnLeave = (draft: Draft) => {
    const adding = add(draft);
    return keep(adding, "Comment added", async () => unwrap(api.DELETE("/api/v1/comments/{comment_id}", byId((await adding).id))));
  };
  const editOnLeave = (comment: Comment) => (draft: Draft) =>
    keep(edit(comment.id, draft), "Comment saved", () => edit(comment.id, { content: comment.content, attachment_ids: comment.attachments.map((f) => f.id) }));
  const when = (comment: Comment) => {
    const { day, time } = localMoment(comment.created_at, timezone);
    return `${dayLabel(day, today)} ${time}${comment.updated_at > comment.created_at ? " · edited" : ""}`;
  };

  return (
    <Box component="section" aria-label="Comments">
      <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
        Comments
      </Typography>
      {list.isPending && <CircularProgress size={20} aria-label="Loading comments" />}
      {list.isError && <Alert severity="error">Could not load the comments: {list.error.message}</Alert>}
      {remove.isError && <Alert severity="error">Not deleted: {remove.error.message}</Alert>}
      {(list.data ?? []).length > 0 && (
        <Stack component="ul" spacing={1} sx={{ listStyle: "none", p: 0, m: 0, mb: 2 }}>
          {(list.data ?? []).map((comment) => (
            <CommentItem key={comment.id} comment={comment} when={when(comment)} onEdit={(draft) => edit(comment.id, draft)} onLeave={editOnLeave(comment)} onDelete={() => remove.mutate(comment.id)} />
          ))}
        </Stack>
      )}
      <CommentForm label="Add a comment" submit="Comment" onSubmit={add} onLeave={addOnLeave} />
    </Box>
  );
}
