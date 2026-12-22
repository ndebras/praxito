import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** One subject of the settings, in a card that the list of subjects links to (`#id`). */
export function SettingsSection({ id, title, icon, description, children }: { id: string; title: string; icon: ReactNode; description: ReactNode; children: ReactNode }) {
  return (
    <Paper
      component="section"
      variant="outlined"
      id={id}
      aria-labelledby={`${id}-title`}
      // Below the app bar once a link scrolled to it.
      sx={{ p: { xs: 2, sm: 3 }, scrollMarginTop: 88, "& .MuiSvgIcon-root": { flexShrink: 0 } }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 0.5 }}>
        <Box sx={{ display: "flex", color: "primary.main" }}>{icon}</Box>
        <Typography id={`${id}-title`} variant="h6" component="h2">
          {title}
        </Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
        {description}
      </Typography>
      {children}
    </Paper>
  );
}
