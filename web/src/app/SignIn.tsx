import GitHubIcon from "@mui/icons-material/GitHub";
import { Box, Button, Paper, Typography } from "@mui/material";
import { useLocation } from "react-router";

export function SignIn() {
  const { pathname, search } = useLocation();
  const next = encodeURIComponent(pathname + search);
  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 2 }}>
      <Paper variant="outlined" sx={{ p: 4, maxWidth: 360, width: "100%", textAlign: "center" }}>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 600 }}>
          Praxito ToDo List
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>
          Your tasks, from the browser and from Claude.
        </Typography>
        <Button variant="contained" size="large" fullWidth startIcon={<GitHubIcon />} href={`/auth/login?next=${next}`}>
          Sign in with GitHub
        </Button>
      </Paper>
    </Box>
  );
}
