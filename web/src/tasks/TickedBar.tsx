import { Box } from "@mui/material";

/** The share of the checkboxes of a description that are ticked: a small bar and "1/2".
 * The sub-tasks have their own counter. */
export function TickedBar({ done, total, wide = false }: { done: number; total: number; /** As wide as its place. */ wide?: boolean }) {
  return (
    <Box
      component="span"
      role="img"
      aria-label={`${done} of ${total} boxes ticked`}
      sx={{ display: wide ? "flex" : "inline-flex", alignItems: "center", gap: wide ? 1 : 0.5, typography: "caption", color: "text.secondary" }}
    >
      <Box component="span" sx={{ width: wide ? undefined : 40, flexGrow: wide ? 1 : 0, height: wide ? 6 : 4, borderRadius: 1, bgcolor: "action.selected", overflow: "hidden" }}>
        <Box component="span" sx={{ display: "block", height: "100%", width: `${(100 * done) / total}%`, bgcolor: done === total ? "success.main" : "primary.main" }} />
      </Box>
      {done}/{total}
    </Box>
  );
}
