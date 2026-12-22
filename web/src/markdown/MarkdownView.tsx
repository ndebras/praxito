import { Box } from "@mui/material";
import { useMemo, type ReactNode } from "react";
import { toDoc, toMarkdown, type DocNode, type Mark } from "./doc";
import { proseStyles } from "./styles";

const plain = (node: DocNode): string => node.text ?? (node.content ?? []).map(plain).join(" ");

function marked(text: ReactNode, mark: Mark): ReactNode {
  switch (mark.type) {
    case "bold":
      return <strong>{text}</strong>;
    case "italic":
      return <em>{text}</em>;
    case "strike":
      return <s>{text}</s>;
    case "code":
      return <code>{text}</code>;
    case "link":
      // Only http, https and mailto links get here (doc.ts).
      return (
        <a href={mark.attrs?.href} title={mark.attrs?.title ?? undefined} target="_blank" rel="noopener noreferrer">
          {text}
        </a>
      );
  }
}

function render(node: DocNode, toggle: ((item: DocNode) => void) | undefined, key?: number): ReactNode {
  const children = () => (node.content ?? []).map((child, i) => render(child, toggle, i));
  switch (node.type) {
    case "text":
      return <span key={key}>{(node.marks ?? []).reduceRight<ReactNode>((text, mark) => marked(text, mark), node.text)}</span>;
    case "hardBreak":
      return <br key={key} />;
    case "heading": {
      const Tag = `h${Number(node.attrs?.level ?? 1)}` as "h1";
      return <Tag key={key}>{children()}</Tag>;
    }
    case "bulletList":
      return <ul key={key}>{children()}</ul>;
    case "orderedList":
      return (
        <ol key={key} start={Number(node.attrs?.start ?? 1)}>
          {children()}
        </ol>
      );
    case "listItem":
      return <li key={key}>{children()}</li>;
    case "taskList":
      return (
        <ul key={key} data-type="taskList">
          {children()}
        </ul>
      );
    case "taskItem":
      return (
        <li key={key} data-checked={Boolean(node.attrs?.checked)}>
          <label>
            <input type="checkbox" aria-label={plain(node.content?.[0] ?? node) || "Empty item"} checked={Boolean(node.attrs?.checked)} disabled={!toggle} onChange={() => toggle?.(node)} />
          </label>
          <div>{children()}</div>
        </li>
      );
    case "blockquote":
      return <blockquote key={key}>{children()}</blockquote>;
    case "horizontalRule":
      return <hr key={key} />;
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{plain(node)}</code>
        </pre>
      );
    default:
      return <p key={key}>{node.content ? children() : <br />}</p>;
  }
}

/** A whole Markdown text, to read (SAI-05). With `onChange`, its checkboxes can be ticked.
 * Nothing is injected as HTML: every piece becomes a React element. */
export function MarkdownView({ text, onChange }: { text: string; onChange?: (markdown: string) => void }) {
  const doc = useMemo(() => toDoc(text), [text]);
  const toggle = (item: DocNode) => {
    const flip = (node: DocNode): DocNode =>
      node === item ? { ...node, attrs: { ...node.attrs, checked: !node.attrs?.checked } } : node.content ? { ...node, content: node.content.map(flip) } : node;
    onChange?.(toMarkdown(flip(doc)));
  };
  return <Box sx={proseStyles}>{(doc.content ?? []).map((node, i) => render(node, onChange && toggle, i))}</Box>;
}
