import CloudUploadIcon from "@mui/icons-material/CloudUploadOutlined";
import { Box } from "@mui/material";
import { usePending } from "./queue";

/** On a task with a change the server does not have yet. */
export function NotSent({ taskId }: { taskId: string }) {
  if (!usePending(taskId)) return null;
  return (
    <Box component="span" title="This change is sent once the network is back" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, typography: "caption", color: "text.secondary" }}>
      <CloudUploadIcon sx={{ fontSize: 14 }} />
      Not sent yet
    </Box>
  );
}
