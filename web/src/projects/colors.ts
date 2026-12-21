/** Project colors, stored by name; any other stored value is used as a CSS color. */
export const PROJECT_COLORS: Record<string, string> = {
  grey: "#808080",
  red: "#d1453b",
  orange: "#eb8909",
  yellow: "#c9a900",
  green: "#299438",
  teal: "#158fad",
  blue: "#4073ff",
  violet: "#884dff",
  pink: "#e05194",
};

export function projectColor(color: string): string {
  return PROJECT_COLORS[color] ?? color;
}
