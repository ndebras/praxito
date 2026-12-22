import CircleIcon from "@mui/icons-material/Circle";
import { MenuItem, TextField } from "@mui/material";
import { PROJECT_COLORS } from "./colors";

/** The color of a project, a filter or a label. */
export function ColorField({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <TextField select label="Color" value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(PROJECT_COLORS).map(([key, hex]) => (
        <MenuItem key={key} value={key}>
          <CircleIcon fontSize="small" sx={{ color: hex, mr: 1 }} />
          {key[0].toUpperCase() + key.slice(1)}
        </MenuItem>
      ))}
      {!(value in PROJECT_COLORS) && <MenuItem value={value}>{value}</MenuItem>}
    </TextField>
  );
}
