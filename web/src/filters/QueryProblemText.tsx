import { Box, Typography } from "@mui/material";
import type { QueryProblem } from "./filters";

/** The query with the faulty part underlined in red, and the cause below it. */
export function QueryProblemText({ query, problem, id }: { query: string; problem: QueryProblem; id?: string }) {
  const start = Math.min(problem.position, query.length);
  const end = Math.min(start + problem.length, query.length);
  return (
    <Box id={id} role="alert" sx={{ mt: 1 }}>
      <Typography component="div" variant="body2" sx={{ fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
        {query.slice(0, start)}
        <Box
          component="mark"
          data-testid="query-problem"
          sx={{ bgcolor: "transparent", color: "error.main", textDecoration: "underline wavy", textDecorationColor: "currentColor" }}
        >
          {start < query.length ? query.slice(start, end) : "\u00a0"}
        </Box>
        {query.slice(end)}
      </Typography>
      <Typography variant="body2" color="error">
        {problem.message}
      </Typography>
    </Box>
  );
}
