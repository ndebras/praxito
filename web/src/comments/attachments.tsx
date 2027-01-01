import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import DownloadIcon from "@mui/icons-material/Download";
import { Alert, Box, Button, Chip, CircularProgress, Dialog, IconButton, Link, Stack, Typography } from "@mui/material";
import { useRef, useState } from "react";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { useMe } from "../app/session";
import { useOffline } from "../offline/network";

export type Attachment = components["schemas"]["AttachmentOut"];

/** Types the server lets the browser show; the others are downloaded. */
const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const fileUrl = (file: Attachment) => `/api/v1/attachments/${file.id}`;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function upload(file: File) {
  const content = await file.arrayBuffer();
  return unwrap(
    api.POST("/api/v1/attachments", {
      params: { query: { name: file.name || "file" } },
      body: "", // the bytes themselves, not JSON
      bodySerializer: () => content,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    }),
  );
}

/** The files of a comment being written: each is uploaded as soon as it is chosen. */
export function useFiles(initial: Attachment[]) {
  const maxMb = useMe().data?.attachment_max_mb ?? 5;
  const [files, setFiles] = useState(initial);
  const [pending, setPending] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  // The files as they are now, and the uploads on their way: they outlive the form.
  const latest = useRef(initial);
  const uploads = useRef(new Set<Promise<void>>());
  const change = (next: Attachment[]) => {
    latest.current = next;
    setFiles(next);
  };
  const add = async (chosen: File[]) => {
    setErrors([]);
    setPending((n) => n + chosen.length);
    const all = Promise.all(
      chosen.map(async (file) => {
        try {
          if (file.size > maxMb * 1024 * 1024) throw new Error(`larger than ${maxMb} MB`);
          const added = await upload(file);
          change([...latest.current, added]);
        } catch (error) {
          setErrors((all) => [...all, `${file.name}: ${(error as Error).message}`]);
        } finally {
          setPending((n) => n - 1);
        }
      }),
    ).then(() => undefined);
    uploads.current.add(all);
    await all;
    uploads.current.delete(all);
  };
  /** The files once everything is uploaded. */
  const settled = async () => {
    await Promise.all(uploads.current);
    return latest.current;
  };
  /** Whether files were added or removed, uploads on their way included. */
  const changed = () => uploads.current.size > 0 || latest.current.map((f) => f.id).join() !== initial.map((f) => f.id).join();
  return {
    files,
    pending,
    errors,
    maxMb,
    add,
    settled,
    changed,
    remove: (id: string) => change(latest.current.filter((f) => f.id !== id)),
    reset: () => (change(initial), setErrors([])),
  };
}

/** Button to choose files, with those already chosen. */
export function FilePicker({ state }: { state: ReturnType<typeof useFiles> }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {(state.files.length > 0 || state.pending > 0) && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, alignItems: "center" }}>
          {state.files.map((file) => (
            <Chip key={file.id} size="small" label={file.name} onDelete={() => state.remove(file.id)} deleteIcon={<CloseIcon aria-label={`Remove ${file.name}`} />} sx={{ maxWidth: "100%" }} />
          ))}
          {state.pending > 0 && <CircularProgress size={18} aria-label="Uploading" />}
        </Stack>
      )}
      {state.errors.map((error) => (
        <Alert key={error} severity="error" sx={{ overflowWrap: "anywhere" }}>
          Not attached: {error}
        </Alert>
      ))}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Files to attach"
        onChange={(e) => {
          void state.add([...(e.target.files ?? [])]);
          e.target.value = ""; // the same file can be chosen again
        }}
      />
      <Button size="small" color="inherit" startIcon={<AttachFileIcon />} title={`At most ${state.maxMb} MB per file; an image can also be pasted`} onClick={() => input.current?.click()} sx={{ alignSelf: "flex-start" }}>
        Attach files
      </Button>
    </>
  );
}

/** The files of a comment: small images that open in place, links for the others. */
export function FileList({ files }: { files: Attachment[] }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  const offline = useOffline();
  if (files.length === 0) return null;
  // The device keeps no file: their names, and why they do not open.
  if (offline) {
    return (
      <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
        {files.map((file) => `${file.name} (${formatSize(file.size)})`).join(", ")}. Opening a file needs the network.
      </Typography>
    );
  }
  return (
    <Stack component="ul" aria-label="Files" direction="row" sx={{ listStyle: "none", p: 0, m: 0, mt: 0.5, pr: 1, flexWrap: "wrap", gap: 1, alignItems: "center" }}>
      {files.map((file) => (
        <Box component="li" key={file.id} sx={{ maxWidth: "100%" }}>
          {SHOWN.has(file.mime_type) ? (
            <Box component="button" type="button" aria-label={`Open ${file.name}`} title={file.name} onClick={() => setOpen(file)} sx={{ p: 0, border: 1, borderColor: "divider", borderRadius: 1, overflow: "hidden", cursor: "pointer", display: "block", bgcolor: "background.paper" }}>
              <Box component="img" src={fileUrl(file)} alt="" loading="lazy" sx={{ display: "block", height: 96, minWidth: 48, maxWidth: 200, objectFit: "cover" }} />
            </Box>
          ) : (
            <Link href={fileUrl(file)} download={file.name} variant="body2" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, overflowWrap: "anywhere" }}>
              <DownloadIcon sx={{ fontSize: 16 }} />
              {file.name} ({formatSize(file.size)})
            </Link>
          )}
        </Box>
      ))}
      {open && (
        <Dialog open onClose={() => setOpen(null)} maxWidth="lg" slotProps={{ paper: { "aria-label": open.name } }}>
          <Stack direction="row" sx={{ alignItems: "center", pl: 2, pr: 1, py: 0.5 }}>
            <Typography variant="body2" noWrap sx={{ flexGrow: 1 }}>
              {open.name}
            </Typography>
            <IconButton component="a" href={`${fileUrl(open)}?download=true`} download={open.name} aria-label="Download">
              <DownloadIcon />
            </IconButton>
            <IconButton aria-label="Close image" onClick={() => setOpen(null)}>
              <CloseIcon />
            </IconButton>
          </Stack>
          <Box component="img" src={fileUrl(open)} alt={open.name} sx={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} />
        </Dialog>
      )}
    </Stack>
  );
}
