import { Box, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** The largest round step that gives at most four gridlines. */
export function axisTicks(max: number): number[] {
  const top = Math.max(max, 1);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => top / s <= 4) ?? Math.ceil(top / 4);
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
}

export type Column = { key: string; value: number; /** Under the axis; empty for none. */ tick: string; /** Whole sentence, for the tooltip and screen readers. */ title: string };

const PLOT = 160;

/** Columns over time, one series. Each column says its value on hover and on focus. */
export function Columns({ label, columns, goal }: { label: string; columns: Column[]; goal?: { value: number; name: string } }) {
  const ticks = axisTicks(Math.max(...columns.map((c) => c.value), goal?.value ?? 0));
  const top = ticks.at(-1)!;
  const at = (value: number) => `${(value / top) * 100}%`;
  return (
    <Box role="group" aria-label={label}>
      {/* Above the plot: on it, the name would hide the top of a column. */}
      {goal && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <Box aria-hidden sx={{ width: 24, borderTop: "1.5px dashed", borderColor: "text.secondary" }} />
          <Typography variant="caption" color="text.secondary">
            {goal.name}: {goal.value}
          </Typography>
        </Box>
      )}
      <Box sx={{ display: "flex", pt: 1 }}>
        <Box aria-hidden sx={{ position: "relative", width: 28, height: PLOT, flexShrink: 0 }}>
          {ticks.map((tick) => (
            <Typography key={tick} variant="caption" color="text.secondary" sx={{ position: "absolute", right: 8, bottom: at(tick), transform: "translateY(50%)" }}>
              {tick}
            </Typography>
          ))}
        </Box>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Box sx={{ position: "relative", height: PLOT }}>
            {ticks.map((tick) => (
              <Box key={tick} aria-hidden sx={{ position: "absolute", left: 0, right: 0, bottom: at(tick), borderTop: 1, borderColor: "divider" }} />
            ))}
            <Box sx={{ position: "absolute", inset: 0, display: "flex" }}>
              {columns.map((column) => (
                <Tooltip key={column.key} title={column.title} placement="top" arrow>
                  <Box
                    role="img"
                    tabIndex={0}
                    aria-label={column.title}
                    sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", px: "1px", outlineOffset: -2, "&:hover > div, &:focus-visible > div": { opacity: 0.75 } }}
                  >
                    <Box sx={{ width: "100%", maxWidth: 24, height: at(column.value), bgcolor: "primary.main", borderRadius: "4px 4px 0 0" }} />
                  </Box>
                </Tooltip>
              ))}
            </Box>
            {goal && (
              <Box aria-hidden sx={{ position: "absolute", left: 0, right: 0, bottom: at(goal.value), borderTop: "1.5px dashed", borderColor: "text.secondary", pointerEvents: "none" }} />
            )}
          </Box>
          <Box aria-hidden sx={{ display: "flex", height: 20 }}>
            {columns.map((column) => (
              <Box key={column.key} sx={{ flex: 1, minWidth: 0, position: "relative" }}>
                {column.tick && (
                  <Typography variant="caption" color="text.secondary" sx={{ position: "absolute", left: 0, whiteSpace: "nowrap" }}>
                    {column.tick}
                  </Typography>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

/** Rows of a name, a bar and its value: the values are all in text, so it is its own table. */
export function Bars({ label, rows }: { label: string; rows: { key: string; name: ReactNode; value: number }[] }) {
  const top = Math.max(...rows.map((r) => r.value), 1);
  return (
    <Box component="ul" aria-label={label} sx={{ listStyle: "none", p: 0, m: 0, display: "grid", gridTemplateColumns: "minmax(88px, auto) 1fr", columnGap: 2, rowGap: 1, alignItems: "center" }}>
      {rows.map((row) => (
        <Box component="li" key={row.key} sx={{ display: "contents" }}>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere", maxWidth: { xs: 130, sm: 220 } }}>
            {row.name}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            {/* Leaves room for the value at the end of the longest bar. */}
            <Box aria-hidden sx={{ height: 16, width: `calc((100% - 48px) * ${row.value / top})`, bgcolor: "primary.main", borderRadius: "0 4px 4px 0" }} />
            <Typography variant="body2">{row.value}</Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** One number and what it is, with a note under it. */
export function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <Box sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2, minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography sx={{ fontSize: 28, fontWeight: 600, lineHeight: 1.3 }}>{value}</Typography>
      {note && (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      )}
    </Box>
  );
}
