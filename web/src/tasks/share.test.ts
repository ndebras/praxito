import { describe, expect, it } from "vitest";
import { bookmarkletCode, sharedSentence } from "./share";

const shared = (fields: Record<string, string>) => sharedSentence(new URLSearchParams(fields));

describe("what is shared with Praxito", () => {
  it("makes a link with the title of the page", () => {
    expect(shared({ title: "The [big] news", url: "https://example.org/a" })).toEqual({ text: "[The (big) news](https://example.org/a)", untitled: null });
  });

  it("finds the address that Android puts in the text or in the title", () => {
    expect(shared({ title: "News", text: "https://example.org/a" })?.text).toBe("[News](https://example.org/a)");
    expect(shared({ title: "https://example.org/a" })).toEqual({ text: "https://example.org/a", untitled: "https://example.org/a" });
    expect(shared({ text: "Look at this\nhttps://example.org/a" })).toEqual({ text: "https://example.org/a Look at this", untitled: "https://example.org/a" });
  });

  it("keeps a quote next to the link, not a repeated title or address", () => {
    expect(shared({ title: "News", text: '"A quote" https://example.org/a' })?.text).toBe('[News](https://example.org/a) "A quote"');
    expect(shared({ title: "News", text: "News https://example.org/a", url: "https://example.org/a" })?.text).toBe("[News](https://example.org/a)");
  });

  it("takes a text without an address, within the length of a title", () => {
    expect(shared({ text: "Buy  milk\nand bread" })).toEqual({ text: "Buy milk and bread", untitled: null });
    expect(shared({ text: "a ".repeat(3000) })?.text).toHaveLength(1000);
    expect(shared({ title: " " })).toBeNull();
  });

  it("sends the open page from the bookmarklet", () => {
    let opened = "";
    const code = decodeURI(bookmarkletCode("https://tasks.example.com").replace("javascript:", ""));
    new Function("open", "document", "location", code)((url: string) => (opened = url), { title: "R&D #1 [draft]" }, { href: "https://example.org/?a=1&b=2#c" });
    expect(opened).toMatch(/^https:\/\/tasks\.example\.com\/add\?/);
    expect(sharedSentence(new URL(opened).searchParams)?.text).toBe("[R&D #1 (draft)](https://example.org/?a=1&b=2#c)");
  });
});
