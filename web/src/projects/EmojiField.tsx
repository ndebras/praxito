import { Box, ButtonBase, TextField } from "@mui/material";
import { COMMON_EMOJI, lastEmoji } from "./emoji";

/** The emoji of a project: typed, or picked among a few. */
export function EmojiField({ value, onChange }: { value: string; onChange: (emoji: string) => void }) {
  return (
    <Box>
      <TextField
        fullWidth
        label="Emoji"
        value={value}
        onChange={(e) => onChange(lastEmoji(e.target.value) ?? "")}
        helperText="Shown in the menu instead of the color. Type one, or pick one below."
      />
      <Box role="group" aria-label="Common emoji" sx={{ display: "flex", flexWrap: "wrap", mt: 0.5 }}>
        {COMMON_EMOJI.map((emoji) => (
          <ButtonBase
            key={emoji}
            aria-label={emoji}
            aria-pressed={emoji === value}
            onClick={() => onChange(emoji === value ? "" : emoji)}
            sx={{ width: 36, height: 36, fontSize: 20, borderRadius: 1, bgcolor: emoji === value ? "action.selected" : undefined, "&:hover, &:focus-visible": { bgcolor: "action.hover" } }}
          >
            {emoji}
          </ButtonBase>
        ))}
      </Box>
    </Box>
  );
}
