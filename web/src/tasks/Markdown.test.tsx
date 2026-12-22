import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

const html = (text: string, links = true) => render(<Markdown text={text} links={links} />).container.innerHTML;

describe("Markdown", () => {
  it("renders bold, italic, code and links", () => {
    const out = html("**Pay** the _electricity_ *bill* with `sepa` [here](https://example.com) or https://example.org/a.");
    expect(out).toContain("<strong>Pay</strong>");
    expect(out).toContain("<em>electricity</em>");
    expect(out).toContain("<em>bill</em>");
    expect(out).toContain(">sepa</code>");
    expect(out).toMatch(/<a [^>]*href="https:\/\/example.com"[^>]*>here<\/a>/);
    expect(out).toMatch(/href="https:\/\/example.org\/a"/);
    expect(out).toMatch(/a<\/a>\.<\/span>$/);
  });

  it("never injects HTML nor unsafe links", () => {
    const out = html("<img src=x onerror=alert(1)> [x](javascript:alert(1)) snake_case_name");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
    expect(out).not.toContain("javascript:alert(1)\"");
    expect(out).toContain("snake_case_name");
  });

  it("keeps line breaks and can render links as text", () => {
    const out = html("one\n[two](https://a.b)", false);
    expect(out).toContain("<br>");
    expect(out).not.toContain("<a ");
  });
});
