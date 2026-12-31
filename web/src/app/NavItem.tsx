import { ListItemButton, ListItemIcon, ListItemText } from "@mui/material";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { DROP_PROJECT, useIsDropTarget } from "../tasks/sidebarDrop";

/** A page in the sidebar; with `projectId`, tasks can be dropped on it. */
export function NavItem({ to, icon, label, depth = 0, projectId }: { to: string; icon: ReactNode; label: string; depth?: number; projectId?: string }) {
  const target = useIsDropTarget(projectId);
  return (
    <ListItemButton
      component={NavLink}
      to={to}
      {...{ [DROP_PROJECT]: projectId }}
      sx={{
        pl: 2 + depth * 2,
        "&.active": { bgcolor: "action.selected" },
        ...(target && { outline: 2, outlineColor: "primary.main", outlineOffset: -2, borderRadius: 1 }),
      }}
    >
      <ListItemIcon sx={{ minWidth: 36 }}>{icon}</ListItemIcon>
      <ListItemText primary={label} slotProps={{ primary: { noWrap: true } }} />
    </ListItemButton>
  );
}
