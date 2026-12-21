import { Box, Link } from "@mui/material";
import type { ReactNode } from "react";

/**
 * A safe subset of Markdown (SAI-05): **bold**, *italic* or _italic_, `code`,
 * [links](https://…) and bare URLs. Nothing is injected as HTML: every piece becomes a
 * React element. `links={false}` renders links as plain underlined text, for places
 * that are themselves clickable (a task row).
 */
const PATTERN =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*|(?<![\w])_[^_\s][^_\n]*_(?![\w]))|(\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\))|((?:https?:\/\/)[^\s<>()]+[^\s<>().,;:!?'"])/g;

function safeHref(href: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : null;
}

export function renderInline(text: string, links = true, key = "m"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(PATTERN)) {
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const k = `${key}-${index++}`;
    const [whole, code, bold, italic, link, url] = match;
    if (code) {
      out.push(
        <Box component="code" key={k} sx={{ fontFamily: "monospace", fontSize: "0.9em", px: 0.5, borderRadius: 0.5, bgcolor: "action.hover" }}>
          {code.slice(1, -1)}
        </Box>,
      );
    } else if (bold) {
      out.push(<strong key={k}>{renderInline(bold.slice(2, -2), links, k)}</strong>);
    } else if (italic) {
      out.push(<em key={k}>{renderInline(italic.slice(1, -1), links, k)}</em>);
    } else if (link || url) {
      const [label, href] = link ? [link.slice(1, link.indexOf("](")), link.slice(link.indexOf("](") + 2, -1)] : [url, url];
      const safe = safeHref(href);
      out.push(
        links && safe ? (
          <Link key={k} href={safe} target="_blank" rel="noopener noreferrer">
            {label}
          </Link>
        ) : (
          <Box component="span" key={k} sx={{ textDecoration: "underline" }}>
            {label}
          </Box>
        ),
      );
    } else {
      out.push(whole);
    }
    last = start + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Inline Markdown, keeping line breaks. */
export function Markdown({ text, links = true }: { text: string; links?: boolean }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {renderInline(line, links, `l${i}`)}
          {i < lines.length - 1 && <br />}
        </span>
      ))}
    </>
  );
}
