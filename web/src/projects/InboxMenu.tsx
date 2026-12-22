import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import { IconButton, Menu, MenuItem } from "@mui/material";
import { useState } from "react";
import type { Project } from "../api/client";
import { ArchivedSections } from "../sections/ArchivedSections";

/** The Inbox cannot be edited, archived or deleted: its menu only finds its archived sections. */
export function InboxMenu({ inbox }: { inbox: Project }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sections, setSections] = useState(false);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton aria-label="Inbox actions" onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreHorizIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        <MenuItem onClick={() => (close(), setSections(true))}>Archived sections</MenuItem>
      </Menu>
      <ArchivedSections projectId={inbox.id} open={sections} onClose={() => setSections(false)} />
    </>
  );
}
