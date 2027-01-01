import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { useLocation, useNavigate } from "react-router";
import { queue, useNews } from "./queue";

/** What became of the changes made offline when it is not what one expects: stays until it is closed. */
export function OfflineNews() {
  const news = useNews();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (news.length === 0) return null;
  return (
    <Stack component="section" aria-label="Changes made offline" spacing={1} sx={{ mb: 2 }}>
      {news.map(({ id, text, lost = [], task_id }) => (
        <Alert
          key={id}
          severity="info"
          onClose={() => void queue.dismiss([id])}
          slotProps={{ closeButton: { "aria-label": "Close this message" } }}
        >
          {text}
          {lost.map(({ name, value }) => (
            <Typography key={name} variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {name}: {value}
            </Typography>
          ))}
          {task_id && (
            <Box>
              <Button size="small" color="inherit" sx={{ ml: -0.5 }} onClick={() => navigate(`${pathname}?task=${task_id}`)}>
                Open the task
              </Button>
            </Box>
          )}
        </Alert>
      ))}
      {news.length > 1 && (
        <Button size="small" sx={{ alignSelf: "flex-end" }} onClick={() => void queue.dismiss(news.map((n) => n.id))}>
          Close all
        </Button>
      )}
    </Stack>
  );
}
