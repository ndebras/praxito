import { useRef } from "react";
import { useLabelSuggestions } from "../tasks/LabelSuggestions";
import { useLinkTitles } from "../tasks/linkTitles";

/** The title of a new task, typed in its block: Enter or leaving the field saves it, Escape gives up. */
export function DraftField({ onSave, onCancel }: { onSave: (text: string) => Promise<unknown>; onCancel: () => void }) {
  // Enter saves, then the field loses the focus: once is enough.
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const links = useLinkTitles((change) => {
    if (input.current) input.current.value = change(input.current.value);
  });
  const suggestions = useLabelSuggestions();
  const save = async (field: HTMLInputElement) => {
    if (saving.current) return;
    if (!field.value.trim()) return onCancel();
    saving.current = true;
    await links.settled();
    if (!input.current) return; // given up meanwhile
    // Not saved: the text stays, to try again.
    await onSave(field.value.trim()).catch(() => {
      saving.current = false;
    });
  };
  return (
    <>
    <input
      ref={input}
      onPaste={links.onPaste}
      autoFocus
      className="praxis-draft"
      aria-label="New task"
      placeholder="New task"
      maxLength={2000}
      onChange={suggestions.track}
      onSelect={suggestions.track}
      {...suggestions.aria}
      onBlur={(e) => {
        suggestions.close();
        void save(e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Not for the block around, which would open on Enter.
        e.stopPropagation();
        if (suggestions.onKeyDown(e)) return;
        if (e.key === "Enter") void save(e.currentTarget);
        if (e.key === "Escape") {
          saving.current = true;
          onCancel();
        }
      }}
    />
    {suggestions.list}
    </>
  );
}
