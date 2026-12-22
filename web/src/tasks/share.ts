import { soleUrl, titledLink } from "./linkTitles";

/** Longest title of a task. */
const MAX_SENTENCE = 1000;

export type Shared = {
  /** What quick add opens with. */
  text: string;
  /** An address in it whose page has to be read for its title. */
  untitled: string | null;
};

const oneLine = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/**
 * What a page or an app shared with `/add?title=&text=&url=` (SAI-08), as a quick add sentence.
 * Android leaves `url` empty and puts the address in `text`, sometimes in `title`.
 */
export function sharedSentence(params: URLSearchParams): Shared | null {
  const found = { title: oneLine(params.get("title")), text: oneLine(params.get("text")) };
  let url = soleUrl(params.get("url") ?? "");
  for (const key of ["text", "title"] as const) {
    const words = found[key].split(" ");
    const at = words.findIndex((word) => (url ? word === url : soleUrl(word)));
    if (at < 0) continue;
    url ??= words[at];
    found[key] = words.filter((word) => word !== url).join(" ");
  }
  const { title, text } = found;
  // Many apps repeat the title in the text.
  const rest = title && (text === title || !text) ? "" : text;
  if (!url) {
    const sentence = [title, rest].filter(Boolean).join(" ");
    return sentence ? { text: sentence.slice(0, MAX_SENTENCE), untitled: null } : null;
  }
  const link = title ? titledLink(title, url) : url;
  const room = Math.max(0, MAX_SENTENCE - link.length - 1);
  return { text: `${link} ${rest.slice(0, room)}`.trim(), untitled: title ? null : url };
}

/** The code of the bookmark that sends the open page to this Praxito. */
export const bookmarkletCode = (origin: string) =>
  `javascript:(()=>{open(${JSON.stringify(`${origin}/add?`)}+new URLSearchParams({title:document.title,url:location.href}))})()`;
