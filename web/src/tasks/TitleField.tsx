import { Box, TextField, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Task } from "../api/client";
import { Highlighted, type Span } from "./Highlighted";
import { useLabelSuggestions } from "./LabelSuggestions";
import { useLinkTitles } from "./linkTitles";
import { readTitle, typedPart } from "./titleWords";
import { useDebounced } from "./useDebounced";

/**
 * The title of an open task, saved when the field or the panel is left. What is typed in it is
 * read as in quick add (see `readTitle`), and shown under the field meanwhile: a click on
 * a highlight keeps that piece in the title.
 */
export function TitleField({ task, onSave }: { task: Task; onSave: (title: string, kept: Span[]) => Promise<Task> }) {
  const [draft, setDraft] = useState(task.content);
  const [seen, setSeen] = useState(task.content);
  const [kept, setKept] = useState<Span[]>([]);
  const [focused, setFocused] = useState(false);
  if (seen !== task.content) {
    // The task changed on the server: show the new value, unless another one is being typed.
    setSeen(task.content);
    if (!focused || draft === seen) {
      setDraft(task.content);
      setKept([]);
    }
  }
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  // What is being saved, so that leaving the field then the panel saves once.
  const sent = useRef<string | null>(null);
  const save = (text: string) => {
    const title = text.trim();
    if (!title || text === task.content || text === sent.current) return;
    sent.current = text;
    onSave(title, kept).then(
      (saved) => {
        // The words that were understood leave the title, unless it was changed again.
        if (latest.current === text) setDraft(saved.content);
        setKept([]);
        sent.current = null;
      },
      () => {
        sent.current = null; // the panel shows the error; the text stays
      },
    );
  };
  // Escape and the Back button close the panel without leaving the field first.
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => save(draft);
  });
  useEffect(() => () => leave.current(), []);
  const links = useLinkTitles((change) => {
    const text = change(latest.current);
    if (text === latest.current) return;
    setDraft(text);
    // Left before the title came: it was saved with the address alone.
    if (document.activeElement !== input.current) save(text);
  });
  const suggestions = useLabelSuggestions();

  const title = useDebounced(draft.trim(), 200);
  const changed = draft !== task.content && title !== "" && title === draft.trim();
  const reading = useQuery({
    queryKey: ["title-words", task.id, task.content, title, kept],
    queryFn: () => readTitle(task, title, kept),
    enabled: changed,
    staleTime: 60_000,
  });
  const tokens = changed ? (reading.data?.tokens ?? []) : [];
  const toggle = ([start, end]: Span) =>
    setKept((spans) => (spans.some(([s, e]) => s === start && e === end) ? spans.filter(([s, e]) => s !== start || e !== end) : [...spans, [start, end]]));

  return (
    <Box>
      <TextField
        label="Title"
        fullWidth
        multiline
        inputRef={input}
        value={draft}
        onPaste={links.onPaste}
        onChange={(e) => {
          setDraft(e.target.value);
          // The pieces before what is typed are still where they were.
          const [start] = typedPart(draft, e.target.value);
          setKept((spans) => spans.filter(([, end]) => end <= start));
          suggestions.track(e);
        }}
        onKeyDown={(e) => void suggestions.onKeyDown(e)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          suggestions.close();
          save(draft);
        }}
        slotProps={{ htmlInput: { onSelect: suggestions.track, ...suggestions.aria } }}
      />
      {suggestions.list}
      {changed && (tokens.length > 0 || kept.length > 0) && (
        // A click here must not leave the field, which would save it.
        <Box onMouseDown={(e) => e.preventDefault()}>
          <Highlighted text={title} tokens={tokens} ignored={kept} onToggle={toggle} />
        </Box>
      )}
      {changed && !!reading.data?.untimed.length && (
        <Typography variant="caption" color="text.secondary" component="p" role="status">
          A reminder needs a task with a time: “{reading.data.untimed.join(" ")}” stays in the title.
        </Typography>
      )}
    </Box>
  );
}
