import { Marked, type Token, type Tokens } from "marked";

/**
 * Markdown and the documents of the editor (ProseMirror JSON), both ways (SAI-05).
 *
 * The text the app keeps is Markdown, also read and written by Claude, the API and the
 * feeds. So nothing may get lost on the way through the editor: what it does not know
 * (tables, images, HTML) stays as the text it is. Line breaks count, as in a plain text.
 */
export type Mark = { type: "bold" | "italic" | "strike" | "code" | "link"; attrs?: { href: string; title?: string | null } };
export type DocNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: Mark[];
};

const none = () => undefined;
const marked = new Marked({ gfm: true, breaks: true });
marked.use({
  tokenizer: {
    html: none,
    tag: none,
    table: none,
    def: none,
    // Indented lines and underlined titles are too easy to type by accident.
    code: none,
    lheading: none,
    // "~5 or ~6" is not struck through: only "~~" is.
    del: (src) => (src.startsWith("~~") ? false : undefined),
  },
});

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
export const isSafeLink = (href: string) => SAFE_LINK.test(href);

const newlines = (text: string) => text.split("\n").length - 1;
const paragraph = (content: DocNode[]): DocNode => (content.length ? { type: "paragraph", content } : { type: "paragraph" });

// --- Markdown to document

function inline(tokens: Token[], marks: Mark[] = []): DocNode[] {
  const out: DocNode[] = [];
  const text = (value: string, own = marks) => {
    if (!value) return;
    const last = out.at(-1);
    // One text for neighbours with the same marks, as the editor has it.
    if (last?.type === "text" && sameMarks(last.marks ?? [], own)) last.text += value;
    else out.push(own.length ? { type: "text", text: value, marks: own } : { type: "text", text: value });
  };
  const nested = (token: Token, mark: Mark) => {
    for (const node of inline((token as Tokens.Generic).tokens ?? [], [...marks, mark])) {
      if (node.type === "text") text(node.text ?? "", node.marks);
      else out.push(node);
    }
  };
  for (const token of tokens) {
    if (token.type === "br") out.push({ type: "hardBreak" });
    else if (token.type === "strong") nested(token, { type: "bold" });
    else if (token.type === "em") nested(token, { type: "italic" });
    else if (token.type === "del") nested(token, { type: "strike" });
    else if (token.type === "codespan") text((token as Tokens.Codespan).text, [...marks, { type: "code" }]);
    else if (token.type === "link" && isSafeLink((token as Tokens.Link).href)) {
      const { href, title } = token as Tokens.Link;
      nested(token, { type: "link", attrs: title ? { href, title } : { href } });
    } else text(token.type === "text" || token.type === "escape" ? (token as Tokens.Text).text : token.raw);
  }
  return out;
}

const EMPTY_TASK = /^\[([ xX])\]$/;

function list(token: Tokens.List): DocNode[] {
  if (token.ordered) {
    const items = token.items.map((item) => ({ type: "listItem", content: itemBlocks(item.tokens) }));
    return [{ type: "orderedList", attrs: { start: Number(token.start) || 1 }, content: items }];
  }
  // Items with and without a checkbox: as many lists as needed, in the same order.
  const lists: DocNode[] = [];
  for (const item of token.items) {
    const empty = EMPTY_TASK.exec(item.text);
    const task = item.task || empty !== null;
    const node: DocNode = task
      ? { type: "taskItem", attrs: { checked: item.checked ?? (empty !== null && empty[1] !== " ") }, content: itemBlocks(empty ? [] : withoutCheckbox(item.tokens)) }
      : { type: "listItem", content: itemBlocks(item.tokens) };
    const type = task ? "taskList" : "bulletList";
    const last = lists.at(-1);
    if (last?.type === type) last.content?.push(node);
    else lists.push({ type, content: [node] });
  }
  return lists;
}

function withoutCheckbox(tokens: Token[]): Token[] {
  const [first, ...rest] = tokens;
  if (first?.type === "checkbox") return rest;
  const inner = (first as Tokens.Generic | undefined)?.tokens;
  return inner?.[0]?.type === "checkbox" ? [{ ...first, tokens: inner.slice(1) } as Token, ...rest] : tokens;
}

/** An item starts with a paragraph, even when it is empty. */
function itemBlocks(tokens: Token[]): DocNode[] {
  const content = blocks(tokens);
  return content[0]?.type === "paragraph" ? content : [paragraph([]), ...content];
}

function blocks(tokens: Token[]): DocNode[] {
  const out: DocNode[] = [];
  let gap = 2; // line ends since the last block
  for (const token of tokens) {
    if (token.type === "space") {
      gap += newlines(token.raw);
      continue;
    }
    // Two blank lines or more are empty paragraphs, as typed in the editor.
    if (out.length) for (let blank = gap - 2; blank >= 2; blank -= 2) out.push(paragraph([]));
    const last = out.at(-1);
    if (token.type === "heading") out.push({ type: "heading", attrs: { level: (token as Tokens.Heading).depth }, content: inline(token.tokens ?? []) });
    else if (token.type === "list") out.push(...list(token as Tokens.List));
    else if (token.type === "blockquote") out.push({ type: "blockquote", content: atLeastOne(blocks(token.tokens ?? [])) });
    else if (token.type === "hr") out.push({ type: "horizontalRule" });
    else if (token.type === "code") {
      const { text, lang } = token as Tokens.Code;
      out.push({ type: "codeBlock", attrs: { language: lang || null }, ...(text && { content: [{ type: "text", text }] }) });
    } else {
      const content = inline((token as Tokens.Generic).tokens ?? [{ type: "text", raw: token.raw, text: token.raw } as Tokens.Text]);
      // Lines that follow each other are one paragraph, whatever cut them.
      if (last?.type === "paragraph" && last.content && gap === 1) last.content.push({ type: "hardBreak" }, ...content);
      else out.push(paragraph(content));
    }
    gap = newlines(/\n*$/.exec(token.raw)?.[0] ?? "");
  }
  return out;
}

const atLeastOne = (nodes: DocNode[]) => (nodes.length ? nodes : [paragraph([])]);

export function toDoc(markdown: string): DocNode {
  return { type: "doc", content: atLeastOne(blocks(marked.lexer(markdown.replace(/\r\n?/g, "\n")))) };
}

// --- Document to Markdown

const sameMark = (a: Mark, b: Mark) => a.type === b.type && a.attrs?.href === b.attrs?.href && (a.attrs?.title ?? null) === (b.attrs?.title ?? null);
const sameMarks = (a: Mark[], b: Mark[]) => a.length === b.length && a.every((mark) => b.some((other) => sameMark(mark, other)));

const DELIMITER = { bold: "**", italic: "*", strike: "~~" };

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim() !== "") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function linkText(label: string, plain: string, { href, title }: { href: string; title?: string | null }): string {
  // An address on its own stays as it was typed.
  if (!title && label === plain && [plain, `http://${plain}`, `mailto:${plain}`].includes(href)) return plain;
  const target = /[\s()<>]/.test(href) ? `<${href.replace(/[<>\n]/g, encodeURIComponent)}>` : href;
  return `[${label}](${target}${title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : ""})`;
}

function writeInline(nodes: DocNode[], escape: (text: string) => string): string {
  let out = "";
  for (let i = 0; i < nodes.length; ) {
    const node = nodes[i];
    const marks = node.marks ?? [];
    if (node.type === "hardBreak") out += "\n";
    if (node.type !== "text" || marks.length === 0) {
      out += escape(node.text ?? "");
      i += 1;
      continue;
    }
    // The mark that goes on for longest is the outer one; a code is always the inner one.
    const run = (mark: Mark) => {
      let end = i;
      while (end < nodes.length && nodes[end].marks?.some((m) => sameMark(m, mark))) end += 1;
      return end;
    };
    const outer = marks.filter((m) => m.type !== "code").sort((a, b) => run(b) - run(a))[0];
    if (!outer) {
      out += codeSpan(node.text ?? "");
      i += 1;
      continue;
    }
    const end = run(outer);
    const inside = nodes.slice(i, end).map((n) => ({ ...n, marks: n.marks?.filter((m) => !sameMark(m, outer)) }));
    const text = writeInline(inside, escape);
    if (outer.type === "link" && outer.attrs) out += linkText(text, inside.map((n) => n.text ?? "").join(""), outer.attrs);
    else {
      // "**word **" is not bold: the spaces go outside.
      const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ["", "", text, ""];
      const delimiter = DELIMITER[outer.type as keyof typeof DELIMITER];
      out += core ? `${before}${delimiter}${core}${delimiter}${after}` : text;
    }
    i = end;
  }
  return out;
}

const escapeInline = (text: string) => text.replace(/[\\`*_[\]~]|(?<=https?)(?=:)|(?<=www)(?=\.)/g, (c) => (c ? `\\${c}` : "\\"));
/** The start of a line that would make it something else than text. */
const escapeLines = (text: string) =>
  text.replace(/^([ \t]*)([#>+=-])/gm, "$1\\$2").replace(/^([ \t]*\d+)([.)])/gm, "$1\\$2");

function trimEnds(nodes: DocNode[]): DocNode[] {
  const out = [...nodes];
  while (out.length && (out[0].type === "hardBreak" || out[0].text?.trim() === "")) out.shift();
  while (out.length && (out.at(-1)?.type === "hardBreak" || out.at(-1)?.text?.trim() === "")) out.pop();
  return out;
}

const canonical = (nodes: DocNode[]) =>
  JSON.stringify(nodes.map((n) => [n.type, n.text?.trim(), (n.marks ?? []).map((m) => `${m.type} ${m.attrs?.href ?? ""}`).sort()]));

/** The text of a paragraph or a title. Characters are escaped only when it would read as
 * something else otherwise, so that the text stays as it was typed. */
function writeText(nodes: DocNode[], wrap: (nodes: DocNode[]) => DocNode, prefix = ""): string {
  const content = trimEnds(nodes);
  const wanted = canonical(content);
  const plain = writeInline(content, (text) => text).trim();
  const read = toDoc(prefix + plain).content ?? [];
  if (read.length === 1 && read[0].type === wrap([]).type && canonical(read[0].content ?? []) === wanted) return plain;
  const escaped = writeInline(content, escapeInline).trim();
  return prefix ? escaped : escapeLines(escaped);
}

const indent = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);

function writeList(node: DocNode, other: boolean): string {
  const start = Number(node.attrs?.start ?? 1);
  const lines = (node.content ?? []).map((item, i) => {
    const marker = node.type === "orderedList" ? `${start + i}${other ? ")" : "."}` : other ? "*" : "-";
    const [first, ...rest] = item.content ?? [];
    const task = item.type === "taskItem";
    const children = first?.type === "paragraph" && !first.content?.length && rest.length && !task ? rest : (item.content ?? []);
    let body = writeBlocks(children, true);
    if (!task && /^\[[ xX]\](\s|$)/.test(body)) body = `\\${body}`;
    const checkbox = task ? `[${item.attrs?.checked ? "x" : " "}] ` : "";
    return `${marker} ${checkbox}${indent(body, " ".repeat(marker.length + 1))}`.trimEnd();
  });
  return lines.join("\n");
}

const LISTS = ["bulletList", "orderedList", "taskList"];
const listKind = (node?: DocNode) => (node && LISTS.includes(node.type) ? (node.type === "orderedList" ? "ordered" : "bullet") : null);

function writeBlocks(nodes: DocNode[], inItem = false): string {
  let out = "";
  let other = false;
  nodes.forEach((node, i) => {
    const before = nodes[i - 1];
    // Two lists of the same kind in a row need different markers to stay two.
    other = listKind(node) !== null && node.type === before?.type && !other;
    const tight = inItem && before?.type === "paragraph" && listKind(node) !== null;
    if (i > 0) out += tight ? "\n" : "\n\n";
    out += writeBlock(node, other);
  });
  return out;
}

function writeBlock(node: DocNode, other: boolean): string {
  const content = node.content ?? [];
  switch (node.type) {
    case "heading": {
      const level = Number(node.attrs?.level ?? 1);
      const oneLine = content.map((n) => (n.type === "hardBreak" ? { type: "text", text: " " } : n));
      return `${"#".repeat(level)} ${writeText(oneLine, (c) => ({ type: "heading", content: c }), `${"#".repeat(level)} `)}`.trimEnd();
    }
    case "bulletList":
    case "orderedList":
    case "taskList":
      return writeList(node, other);
    case "blockquote":
      return writeBlocks(content)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "horizontalRule":
      return "---";
    case "codeBlock": {
      const text = content.map((n) => n.text ?? "").join("");
      const fence = "`".repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length + 1)));
      return `${fence}${String(node.attrs?.language ?? "")}\n${text}\n${fence}`;
    }
    default:
      return writeText(content, paragraph);
  }
}

/** Titles, lists and quotes emptied of their text say nothing: their signs would stay alone. */
const saysSomething = (node: DocNode): boolean =>
  Boolean(node.text?.trim()) || ["horizontalRule", "codeBlock"].includes(node.type) || (node.content ?? []).some(saysSomething);

export function toMarkdown(doc: DocNode): string {
  if (!saysSomething(doc)) return "";
  return writeBlocks(doc.content ?? []).replace(/^\n+|\s+$/g, "");
}

const boxes = (nodes: DocNode[]): DocNode[] => nodes.flatMap((n) => [...(n.type === "taskItem" ? [n] : []), ...boxes(n.content ?? [])]);

/** How many checkboxes of a text are ticked, or null when it has none. */
export function ticked(markdown: string): { done: number; total: number } | null {
  if (!/\[[ xX]\]/.test(markdown)) return null; // most texts: no need to read them
  const all = boxes(toDoc(markdown).content ?? []);
  return all.length ? { done: all.filter((n) => n.attrs?.checked).length, total: all.length } : null;
}

/** The first line with some text, without the signs of its title, list or checkbox. */
export function firstLine(markdown: string): string {
  const line = markdown.split("\n").find((l) => /[^\s#>*+`~-]/.test(l)) ?? "";
  return line.replace(/^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)+/, "").trim();
}
