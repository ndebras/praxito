import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";
import { MenuItem, MenuList, Paper, Popper } from "@mui/material";
import { useId, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { useLabels, type Label } from "../filters/filters";
import { projectColor } from "../projects/colors";

type Field = HTMLInputElement | HTMLTextAreaElement;

const SHOWN_MAX = 8;
// What quick add reads as a label (LABEL in api/src/praxis/quickadd/parser.py).
const TYPED = /(?<![\p{L}\p{N}_@])@([\p{L}\p{N}_\-./]*)$/u;
const READABLE = /^[\p{L}\p{N}_][\p{L}\p{N}_\-./]*$/u;
const REST = /^[\p{L}\p{N}_\-./]*/u;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The label being typed just before the caret: its text, and where it is with its @. */
export function typedLabel(text: string, caret: number): { query: string; start: number; end: number } | null {
  const match = TYPED.exec(text.slice(0, caret));
  if (!match) return null;
  const rest = REST.exec(text.slice(caret))?.[0].length ?? 0;
  return { query: match[1], start: match.index, end: caret + rest };
}

/** The labels to propose, those that start with what is typed first; case and accents do not count. */
export function matchingLabels(labels: Label[], query: string): Label[] {
  const typed = plain(query);
  const rank = (label: Label) => {
    const name = plain(label.name);
    return name === typed ? 0 : name.startsWith(typed) ? 1 : name.includes(typed) ? 2 : 3;
  };
  return labels
    .filter((label) => READABLE.test(label.name) && rank(label) < 3)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, SHOWN_MAX);
}

/**
 * Proposes the existing labels while one is typed after `@` in a quick add field (ORG-05).
 * Give `track` to onChange and onSelect, `close` to onBlur, `aria` to the field, and show
 * `list`; `onKeyDown` returns true for the keys it used.
 */
export function useLabelSuggestions(enabled = true) {
  const labels = useLabels();
  const id = useId();
  const [typing, setTyping] = useState<{ field: Field; query: string; start: number; end: number } | null>(null);
  const [index, setIndex] = useState(0);
  // Closed with Escape: stays so until another label is typed.
  const [dismissed, setDismissed] = useState<number | null>(null);

  const options = typing && typing.start !== dismissed ? matchingLabels(labels.data ?? [], typing.query) : [];
  const open = enabled && options.length > 0;
  const active = Math.min(index, options.length - 1);

  const close = () => {
    setTyping(null);
    setDismissed(null);
  };
  const track = (event: SyntheticEvent) => {
    const field = event.target as Field;
    const caret = field.selectionStart;
    const found = caret !== null && caret === field.selectionEnd ? typedLabel(field.value, caret) : null;
    if (!found) return close();
    if (found.query !== typing?.query || found.start !== typing.start) setIndex(0);
    if (found.start !== dismissed) setDismissed(null);
    setTyping({ field, ...found });
  };
  const choose = (label: Label) => {
    if (!typing) return;
    const { field, start, end } = typing;
    const spaced = /^\s/.test(field.value.slice(end));
    field.focus();
    field.setRangeText(`@${label.name}${spaced ? "" : " "}`, start, end, "end");
    if (spaced) field.setSelectionRange(field.selectionEnd! + 1, field.selectionEnd! + 1);
    // As if typed: the field's own onChange follows.
    field.dispatchEvent(new Event("input", { bubbles: true }));
    close();
  };
  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (!open || !typing || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) setIndex((active + move + options.length) % options.length);
    else if (event.key === "Escape") setDismissed(typing.start);
    else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      // Already written in full: the key keeps its usual role.
      if (options[active].name.toLowerCase() === typing.query.toLowerCase()) return false;
      choose(options[active]);
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  const list = (
    <Popper open={open} anchorEl={typing?.field} placement="bottom-start" sx={{ zIndex: "tooltip" }}>
      <Paper
        elevation={8}
        // The field keeps the focus, and what is around it (a calendar block) sees nothing.
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <MenuList id={id} role="listbox" aria-label="Labels" dense sx={{ minWidth: 180, maxWidth: 320 }}>
          {options.map((label, i) => (
            <MenuItem
              key={label.id}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              selected={i === active}
              aria-selected={i === active}
              onClick={() => choose(label)}
              sx={{ gap: 1 }}
            >
              <LabelOutlinedIcon fontSize="small" sx={{ color: projectColor(label.color) }} />
              {label.name}
            </MenuItem>
          ))}
        </MenuList>
      </Paper>
    </Popper>
  );
  const aria = open ? { "aria-autocomplete": "list" as const, "aria-controls": id, "aria-activedescendant": `${id}-${active}` } : {};
  return { track, close, onKeyDown, aria, list };
}
