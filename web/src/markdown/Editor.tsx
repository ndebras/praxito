import CheckBoxOutlinedIcon from "@mui/icons-material/CheckBoxOutlined";
import CodeIcon from "@mui/icons-material/Code";
import FormatBoldIcon from "@mui/icons-material/FormatBold";
import FormatItalicIcon from "@mui/icons-material/FormatItalic";
import FormatListBulletedIcon from "@mui/icons-material/FormatListBulleted";
import FormatListNumberedIcon from "@mui/icons-material/FormatListNumbered";
import InsertLinkIcon from "@mui/icons-material/InsertLink";
import TitleIcon from "@mui/icons-material/Title";
import { Box, Button, Menu, MenuItem, Popover, Stack, TextField, ToggleButton, Typography } from "@mui/material";
import { InputRule, PasteRule, type Extensions } from "@tiptap/core";
import { Code } from "@tiptap/extension-code";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Slice } from "@tiptap/pm/model";
import { EditorContent, useEditor, useEditorState, type Editor as Tiptap } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { linkTitle, soleUrl } from "../tasks/linkTitles";
import { isSafeLink, toDoc, toMarkdown, type DocNode } from "./doc";
import { proseStyles } from "./styles";

export type EditorProps = {
  label: string;
  value: string;
  /** Every change, as Markdown. */
  onChange?: (markdown: string) => void;
  /** Once the text was changed and left, or a box ticked. */
  onSave?: (markdown: string) => void;
  /** Ctrl+Enter. */
  onSubmit?: () => void;
  /** Files pasted in the text. */
  onFiles?: (files: File[]) => void;
  autoFocus?: boolean;
  minHeight?: number;
};

/** As in Markdown, signs with a space inside are only signs: "2 * 3 * 4" has no italic. */
const spaced = (match: RegExpMatchArray) => /^\s|\s$/.test(match.at(-1) ?? "");

const TextKit = StarterKit.extend({
  addExtensions() {
    const kit: Extensions = this.parent?.() ?? [];
    return kit.map((extension) =>
      ["bold", "italic", "strike"].includes(extension.name)
        ? extension.extend({
            addInputRules() {
              const rules: InputRule[] = this.parent?.() ?? [];
              return rules.map((rule) => new InputRule({ find: rule.find, undoable: rule.undoable, handler: (props) => (spaced(props.match) ? null : rule.handler(props)) }));
            },
            addPasteRules() {
              const rules: PasteRule[] = this.parent?.() ?? [];
              return rules.map((rule) => new PasteRule({ find: rule.find, handler: (props) => (spaced(props.match) ? null : rule.handler(props)) }));
            },
          })
        : extension,
    );
  },
});

const extensions = [
  TextKit.configure({
    underline: false, // not in Markdown
    code: false,
    link: { openOnClick: true, defaultProtocol: "https", isAllowedUri: (url) => isSafeLink(url), HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
  }),
  // A code can be bold or a link, as in Markdown.
  Code.extend({ excludes: "" }),
  TaskList,
  TaskItem.configure({ nested: true, a11y: { checkboxLabel: (node) => node.firstChild?.textContent || "Empty item" } }),
];

const read = (editor: Tiptap) => toMarkdown(editor.getJSON() as DocNode);

/** What the user typed as an address: "example.org" is a site, "a@b.c" a mailbox. */
export function toHref(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  if (isSafeLink(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return null; // another protocol
  return /^[^@/]+@[^@/]+$/.test(text) ? `mailto:${text}` : `https://${text}`;
}

function LinkForm({ editor, onClose }: { editor: Tiptap; onClose: () => void }) {
  const current = (editor.getAttributes("link").href as string | undefined) ?? "";
  const [typed, setTyped] = useState(current);
  const href = toHref(typed);
  const apply = () => {
    if (!href) return;
    const chain = editor.chain().focus().extendMarkRange("link");
    // Nothing selected: the address is the text.
    if (editor.state.selection.empty && !current) chain.insertContent({ type: "text", text: typed.trim(), marks: [{ type: "link", attrs: { href } }] }).run();
    else chain.setLink({ href }).run();
    onClose();
  };
  return (
    <Stack component="form" direction="row" spacing={1} sx={{ p: 1.5, alignItems: "center" }} onSubmit={(e) => (e.preventDefault(), e.stopPropagation(), apply())}>
      <TextField autoFocus size="small" label="Address" value={typed} onChange={(e) => setTyped(e.target.value)} error={typed !== "" && !href} />
      <Button type="submit" disabled={!href}>
        Apply
      </Button>
      {current && (
        <Button color="inherit" onClick={() => (editor.chain().focus().extendMarkRange("link").unsetLink().run(), onClose())}>
          Remove
        </Button>
      )}
    </Stack>
  );
}

const LEVELS = [1, 2, 3] as const;

function Toolbar({ editor, label, onPopup }: { editor: Tiptap; label: string; onPopup: (open: boolean) => void }) {
  const [menu, setMenu] = useState<{ kind: "heading" | "link"; anchor: HTMLElement } | null>(null);
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      heading: LEVELS.find((level) => e.isActive("heading", { level })) ?? 0,
      bulletList: e.isActive("bulletList"),
      orderedList: e.isActive("orderedList"),
      taskList: e.isActive("taskList"),
    }),
  });
  const open = (kind: "heading" | "link") => (event: MouseEvent<HTMLElement>) => {
    onPopup(true);
    setMenu({ kind, anchor: event.currentTarget });
  };
  const close = () => {
    setMenu(null);
    onPopup(false);
  };
  const button = (name: string, active: boolean, icon: ReactNode, onClick: (event: MouseEvent<HTMLElement>) => void) => (
    <ToggleButton
      value={name}
      selected={active}
      size="small"
      aria-label={name}
      title={name}
      // The text keeps the focus and its selection.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      sx={{ border: 0, p: 0.75, "& svg": { fontSize: 20 } }}
    >
      {icon}
    </ToggleButton>
  );
  const heading = (level: 0 | 1 | 2 | 3) => {
    close();
    const chain = editor.chain().focus();
    if (level) chain.setHeading({ level }).run();
    else chain.setParagraph().run();
  };
  return (
    <Stack direction="row" role="toolbar" aria-label={`${label} formatting`} sx={{ flexWrap: "wrap", px: 0.5, borderBottom: 1, borderColor: "divider" }}>
      {button("Bold", on.bold, <FormatBoldIcon />, () => editor.chain().focus().toggleBold().run())}
      {button("Italic", on.italic, <FormatItalicIcon />, () => editor.chain().focus().toggleItalic().run())}
      {button("Code", on.code, <CodeIcon />, () => editor.chain().focus().toggleCode().run())}
      {button("Link", on.link, <InsertLinkIcon />, open("link"))}
      {button("Heading", on.heading > 0, <TitleIcon />, open("heading"))}
      {button("Bulleted list", on.bulletList, <FormatListBulletedIcon />, () => editor.chain().focus().toggleBulletList().run())}
      {button("Numbered list", on.orderedList, <FormatListNumberedIcon />, () => editor.chain().focus().toggleOrderedList().run())}
      {button("Checklist", on.taskList, <CheckBoxOutlinedIcon />, () => editor.chain().focus().toggleTaskList().run())}
      <Menu open={menu?.kind === "heading"} anchorEl={menu?.anchor} onClose={close} disableRestoreFocus>
        <MenuItem selected={on.heading === 0} onClick={() => heading(0)}>
          Text
        </MenuItem>
        {LEVELS.map((level) => (
          <MenuItem key={level} selected={on.heading === level} onClick={() => heading(level)} sx={{ fontWeight: 600, fontSize: `${1.4 - level * 0.13}rem` }}>
            Heading {level}
          </MenuItem>
        ))}
      </Menu>
      <Popover open={menu?.kind === "link"} anchorEl={menu?.anchor} onClose={close} disableRestoreFocus anchorOrigin={{ vertical: "bottom", horizontal: "left" }}>
        <LinkForm editor={editor} onClose={close} />
      </Popover>
    </Stack>
  );
}

/** A small WYSIWYG editor whose value is Markdown. Loaded on demand: use MarkdownEditor. */
export default function Editor(props: EditorProps) {
  const { label, value, autoFocus = false, minHeight = 72 } = props;
  const id = useId();
  const latest = useRef(props);
  // The value the text shows, and whether the user changed it since.
  const shown = useRef(value);
  const dirty = useRef(false);
  // The heading menu or the link form has the focus: the text was not left.
  const popup = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  const flush = (editor: Tiptap) => {
    if (!dirty.current) return;
    dirty.current = false;
    const markdown = read(editor);
    if (markdown === shown.current) return;
    shown.current = markdown;
    latest.current.onSave?.(markdown);
  };

  const editor = useEditor({
    extensions,
    content: toDoc(value),
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { role: "textbox", "aria-multiline": "true", "aria-labelledby": id, style: `min-height: ${minHeight}px` },
      handleKeyDown: (_, event) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || !latest.current.onSubmit) return false;
        latest.current.onSubmit();
        return true;
      },
      handlePaste: (view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.length > 0 && latest.current.onFiles) {
          latest.current.onFiles(files);
          return true;
        }
        const url = soleUrl(event.clipboardData?.getData("text/plain") ?? "");
        // Pasted on a selection, the address makes it a link.
        if (url && view.state.selection.empty) void linkTitle(url).then((title) => title && nameLink(url, title));
        return false;
      },
      // Pasted Markdown takes its shape; a plain text stays as it is.
      clipboardTextParser: (text, _context, _plain, view) => {
        const doc = view.state.schema.nodeFromJSON(toDoc(text));
        return doc.childCount === 1 && doc.firstChild?.type.name === "paragraph" ? new Slice(doc.content, 1, 1) : Slice.maxOpen(doc.content);
      },
    },
    onUpdate: ({ editor: e }) => {
      dirty.current = true;
      if (!latest.current.onChange) return;
      shown.current = read(e);
      latest.current.onChange(shown.current);
    },
    onBlur: ({ editor: e }) => {
      if (!popup.current) flush(e);
    },
  });

  /** Gives the link pasted alone the title of its page (SAI-06). */
  const nameLink = (url: string, title: string) => {
    if (editor.isDestroyed) return;
    const { state, view } = editor;
    const { link } = state.schema.marks;
    let done = false;
    state.doc.descendants((node, pos) => {
      const mark = link.isInSet(node.marks);
      if (done || !mark || node.text !== url || mark.attrs.href !== url) return;
      done = true;
      view.dispatch(state.tr.replaceWith(pos, pos + node.nodeSize, state.schema.text(title, node.marks)));
    });
    if (done && !editor.isFocused && !popup.current) flush(editor);
  };

  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    // Changed elsewhere (or emptied by its form): show the new value.
    if (value === shown.current) return;
    shown.current = value;
    // Being written here: the text typed is not taken away, it is saved when it is left.
    if (dirty.current && editor.isFocused && !latest.current.onChange) return;
    dirty.current = false;
    editor.commands.setContent(toDoc(value), { emitUpdate: false });
  }, [editor, value]);
  const leave = useRef(flush);
  useEffect(() => {
    const save = leave.current;
    // A box ticked is saved at once. Tiptap would focus the text first, which opens the keyboard
    // of a phone: the event stops here, and the box is ticked without it.
    const box = root.current;
    const ticked = (event: Event) => {
      const input = event.target as HTMLInputElement;
      const content = input.matches("li input[type=checkbox]") && input.closest("li")?.querySelector(":scope > div");
      if (!content) return;
      event.stopPropagation();
      const { state, view } = editor;
      view.dispatch(state.tr.setNodeAttribute(view.posAtDOM(content, 0) - 1, "checked", input.checked));
      save(editor);
    };
    box?.addEventListener("change", ticked, true);
    return () => {
      box?.removeEventListener("change", ticked, true);
      // The panel closed while writing: keep the text.
      save(editor);
    };
  }, [editor]);

  return (
    <Box
      ref={root}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, "&:focus-within": { borderColor: "primary.main" } }}
    >
      <Typography id={id} variant="caption" color="text.secondary" component="div" sx={{ px: 1.5, pt: 0.75 }}>
        {label}
      </Typography>
      <Toolbar editor={editor} label={label} onPopup={(open) => (popup.current = open)} />
      <Box sx={{ typography: "body2", "& .ProseMirror": { ...proseStyles, px: 1.5, py: 1, outline: "none", whiteSpace: "pre-wrap" } }}>
        <EditorContent editor={editor} />
      </Box>
    </Box>
  );
}
