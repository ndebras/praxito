import { Box } from "@mui/material";
import { lazy, Suspense } from "react";
import type { EditorProps } from "./Editor";
import { MarkdownView } from "./MarkdownView";

const Editor = lazy(() => import("./Editor"));

/** The text editor of descriptions and comments (SAI-05); its library loads with the first
 * one, meanwhile the text can be read. */
export function MarkdownEditor(props: EditorProps) {
  return (
    <Suspense
      fallback={
        <Box aria-busy="true" sx={{ border: 1, borderColor: "divider", borderRadius: 1, px: 1.5, py: 1, typography: "body2", minHeight: 140 }}>
          <MarkdownView text={props.value} />
        </Box>
      }
    >
      <Editor {...props} />
    </Suspense>
  );
}
