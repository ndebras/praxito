import { useRef } from "react";

/** The title of a new task, typed in its block: Enter or leaving the field saves it, Escape gives up. */
export function DraftField({ onSave, onCancel }: { onSave: (text: string) => Promise<unknown>; onCancel: () => void }) {
  // Enter saves, then the field loses the focus: once is enough.
  const saving = useRef(false);
  const save = async (text: string) => {
    if (saving.current) return;
    if (!text.trim()) return onCancel();
    saving.current = true;
    // Not saved: the text stays, to try again.
    await onSave(text.trim()).catch(() => {
      saving.current = false;
    });
  };
  return (
    <input
      autoFocus
      className="praxis-draft"
      aria-label="New task"
      placeholder="New task"
      maxLength={2000}
      onBlur={(e) => void save(e.currentTarget.value)}
      onKeyDown={(e) => {
        // Not for the block around, which would open on Enter.
        e.stopPropagation();
        if (e.key === "Enter") void save(e.currentTarget.value);
        if (e.key === "Escape") {
          saving.current = true;
          onCancel();
        }
      }}
    />
  );
}
