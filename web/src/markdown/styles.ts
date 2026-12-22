import type { SxProps, Theme } from "@mui/material";

/** The same look for a text being read and being written. */
export const proseStyles = {
  overflowWrap: "anywhere",
  "& > :first-of-type": { mt: 0 },
  "& > :last-child": { mb: 0 },
  "& p": { my: 0.75 },
  "& h1, & h2, & h3, & h4, & h5, & h6": { mt: 1.5, mb: 0.5, lineHeight: 1.3, fontWeight: 600 },
  "& h1": { fontSize: "1.35em" },
  "& h2": { fontSize: "1.2em" },
  "& h3, & h4, & h5, & h6": { fontSize: "1.05em" },
  "& ul, & ol": { my: 0.75, pl: 3 },
  "& li > p": { my: 0.25 },
  "& a": { color: "primary.main" },
  "& code": { fontFamily: "monospace", fontSize: "0.9em", px: 0.5, borderRadius: 0.5, bgcolor: "action.hover" },
  "& pre": { my: 0.75, p: 1, borderRadius: 1, bgcolor: "action.hover", overflowX: "auto", whiteSpace: "pre" },
  "& pre code": { p: 0, bgcolor: "transparent" },
  "& blockquote": { my: 0.75, mx: 0, pl: 1.5, borderLeft: 3, borderColor: "divider", color: "text.secondary" },
  "& hr": { my: 1.5, border: 0, borderTop: 1, borderColor: "divider" },
  "& ul[data-type=taskList]": { listStyle: "none", pl: 0 },
  "& ul[data-type=taskList] > li": { display: "flex", alignItems: "flex-start", gap: 1 },
  "& ul[data-type=taskList] > li > label": { display: "flex", flexShrink: 0, mt: "3px" },
  "& ul[data-type=taskList] > li > div": { flexGrow: 1, minWidth: 0 },
  "& ul[data-type=taskList] input": { width: 18, height: 18, m: 0, cursor: "pointer", accentColor: "var(--mui-palette-primary-main)" },
  "& li[data-checked=true] > div > p": { color: "text.secondary", textDecoration: "line-through" },
} satisfies SxProps<Theme>;
