import { ListItemButton, ListItemIcon, ListItemText } from "@mui/material";
import type { ReactNode } from "react";
import { NavLink } from "react-router";

/** A page in the sidebar. */
export function NavItem({ to, icon, label, depth = 0 }: { to: string; icon: ReactNode; label: string; depth?: number }) {
  return (
    <ListItemButton component={NavLink} to={to} sx={{ pl: 2 + depth * 2, "&.active": { bgcolor: "action.selected" } }}>
      <ListItemIcon sx={{ minWidth: 36 }}>{icon}</ListItemIcon>
      <ListItemText primary={label} slotProps={{ primary: { noWrap: true } }} />
    </ListItemButton>
  );
}
