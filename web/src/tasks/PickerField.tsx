import { TextField } from "@mui/material";
import { useEffect, useRef, useState, type ComponentProps } from "react";

/** Not a date on its way to one: "2026" typed on a keyboard goes through the years 2, 20 and 202. */
const complete = (value: string, type: string) => type !== "date" || value >= "1000";

/**
 * A date or a time, saved at once when it is picked. Typed on a keyboard, it is saved when the
 * field or the panel is left: until then it goes through values nobody chose, empty ones included.
 */
export function PickerField({ value, type, onSave, ...props }: { value: string; type: "date" | "time"; onSave: (value: string) => void } & Omit<ComponentProps<typeof TextField>, "value" | "type" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  const [focused, setFocused] = useState(false);
  if (seen !== value) {
    // The task changed on the server: show the new value, unless another one is being typed.
    setSeen(value);
    if (!focused || draft === seen) setDraft(value);
  }
  const typing = useRef(false);
  // Sent, the server's answer not here yet: leaving the field does not send it again.
  const sent = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const leave = () => {
    typing.current = false;
    if (draft === value || draft === sent.current) return;
    // Half typed: the task keeps what it had.
    if (input.current?.validity.badInput || (draft && !complete(draft, type))) return setDraft(value);
    sent.current = draft;
    onSave(draft);
  };
  // Escape and the Back button close the panel without leaving the field first.
  const latest = useRef(leave);
  useEffect(() => {
    latest.current = leave;
  });
  useEffect(() => () => latest.current(), []);

  return (
    <TextField
      size="small"
      sx={{ flex: 1 }}
      {...props}
      type={type}
      value={draft}
      inputRef={input}
      onKeyDown={(e) => {
        if (e.key === "Tab" || e.key === "Escape") return;
        typing.current = true;
        sent.current = null;
      }}
      onPointerDown={() => {
        typing.current = false;
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        if (typing.current) return;
        sent.current = e.target.value;
        onSave(e.target.value);
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        leave();
      }}
      slotProps={{ inputLabel: { shrink: true } }}
    />
  );
}
