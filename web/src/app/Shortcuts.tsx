import { Box, Dialog, DialogContent, DialogTitle, Table, TableBody, TableCell, TableRow } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { isTyping } from "../tasks/keys";

export const SHORTCUTS: [string, string][] = [
  ["Q", "Add a task (quick add)"],
  ["G then I", "Go to the Inbox"],
  ["G then T", "Go to Today"],
  ["G then U", "Go to Upcoming"],
  ["G then C", "Go to the Calendar"],
  ["/", "Search"],
  ["Ctrl+Z", "Undo the last action (10 seconds)"],
  ["Ctrl+click", "Select a task, for a bulk action"],
  ["Shift+click", "Select every task up to this one"],
  ["Esc", "Close a panel or a dialog, end the selection"],
  ["?", "Show this list"],
];

const GO_TO: Record<string, string> = { i: "/inbox", t: "/today", u: "/upcoming", c: "/calendar" };

/** Keyboard shortcuts of the app (VUE-10), and their cheat sheet on "?". */
export function Shortcuts() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const pendingG = useRef(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="presentation"].MuiPopover-root') && event.key !== "?") return;
      if (event.key === "?") {
        event.preventDefault();
        setOpen(true);
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        navigate("/search");
        return;
      }
      const key = event.key.toLowerCase();
      if (pendingG.current > Date.now() && GO_TO[key]) {
        event.preventDefault();
        pendingG.current = 0;
        navigate(GO_TO[key]);
        return;
      }
      pendingG.current = key === "g" ? Date.now() + 1500 : 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return (
    <Dialog open={open} onClose={() => setOpen(false)} aria-labelledby="shortcuts-title">
      <DialogTitle id="shortcuts-title">Keyboard shortcuts</DialogTitle>
      <DialogContent>
        <Table size="small" aria-labelledby="shortcuts-title">
          <TableBody>
            {SHORTCUTS.map(([keys, action]) => (
              <TableRow key={keys}>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  <Box component="kbd" sx={{ fontFamily: "monospace", px: 0.75, py: 0.25, border: 1, borderColor: "divider", borderRadius: 1 }}>
                    {keys}
                  </Box>
                </TableCell>
                <TableCell>{action}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}
