import { createTheme } from "@mui/material/styles";

/** Light and dark themes; the system preference picks one (see App). */
export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    light: { palette: { primary: { main: "#3557c9" } } },
    dark: { palette: { primary: { main: "#8fa8ff" } } },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily:
      'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    button: { textTransform: "none", fontWeight: 600 },
  },
});
