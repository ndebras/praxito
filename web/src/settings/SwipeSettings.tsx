import SwipeIcon from "@mui/icons-material/Swipe";
import { MenuItem, Stack, TextField } from "@mui/material";
import { SWIPE_LABELS, swipeStore, type SwipeAction } from "../tasks/swipe";
import { SettingsSection } from "./SettingsSection";

/** What swiping a task does (VUE-11). */
export function SwipeSettings() {
  const actions = swipeStore.useValue();
  return (
    <SettingsSection
      id="gestures"
      title="Swipe gestures"
      icon={<SwipeIcon />}
      description="On a touch screen, swipe a task of a list to act on it. The choice is for this device."
    >
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        {(["right", "left"] as const).map((side) => (
          <TextField
            key={side}
            select
            size="small"
            label={`Swipe to the ${side}`}
            value={actions[side]}
            onChange={(e) => swipeStore.set({ ...actions, [side]: e.target.value as SwipeAction })}
            sx={{ minWidth: 200 }}
          >
            {Object.entries(SWIPE_LABELS).map(([action, label]) => (
              <MenuItem key={action} value={action}>
                {label}
              </MenuItem>
            ))}
          </TextField>
        ))}
      </Stack>
    </SettingsSection>
  );
}
