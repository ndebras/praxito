import { useEffect, useRef, type ClipboardEvent } from "react";
import { api, unwrap } from "../api/client";

/** The address when the text is one and nothing else (SAI-06). */
export function soleUrl(text: string): string | null {
  const url = text.trim();
  return /^https?:\/\/[^\s<>]+$/i.test(url) && URL.canParse(url) ? url : null;
}

/** The title of the page, or null: an address that cannot be read stays as it is. */
export async function linkTitle(url: string): Promise<string | null> {
  try {
    return (await unwrap(api.POST("/api/v1/links/title", { body: { url }, signal: AbortSignal.timeout(8000) }))).title;
  } catch {
    return null;
  }
}

/** A link for a one-line title, whose Markdown has no escapes. */
export function titledLink(title: string, url: string): string {
  const text = title.replace(/\[/g, "(").replace(/\]/g, ")");
  return `[${text}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
}

/** Puts the link where the address was pasted, if it is still there and on its own. */
export function replaceUrl(text: string, url: string, link: string): { text: string; at: number } | null {
  for (let at = text.indexOf(url); at >= 0; at = text.indexOf(url, at + 1)) {
    const alone = !/\S/.test(text[at - 1] ?? " ") && !/\S/.test(text[at + url.length] ?? " ");
    if (alone) return { text: text.slice(0, at) + link + text.slice(at + url.length), at };
  }
  return null;
}

/**
 * For a text field: an address pasted alone gets the title of its page once it is read.
 * `replace` receives how to change the text; `settled` waits for the titles being read, so
 * that Enter right after the paste does not lose them.
 */
export function useLinkTitles(replace: (change: (text: string) => string, url: string, link: string) => void) {
  const pending = useRef(new Set<Promise<void>>());
  const latest = useRef(replace);
  useEffect(() => {
    latest.current = replace;
  });
  const read = (url: string) => {
    const reading = linkTitle(url).then((title) => {
      pending.current.delete(reading);
      if (!title) return;
      const link = titledLink(title, url);
      latest.current((text) => replaceUrl(text, url, link)?.text ?? text, url, link);
    });
    pending.current.add(reading);
  };
  const onPaste = (event: ClipboardEvent) => {
    const url = soleUrl(event.clipboardData.getData("text"));
    if (url) read(url);
  };
  const settled = async () => {
    await Promise.all(pending.current);
  };
  return { onPaste, read, settled };
}
