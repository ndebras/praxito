import { describe, expect, it } from "vitest";
import { firstLine, toDoc, ticked, toMarkdown, type DocNode } from "./doc";

const again = (markdown: string) => toMarkdown(toDoc(markdown));

describe("Markdown through the editor", () => {
  it.each([
    "one\ntwo\n\nthree",
    "# Title\n\n## Under\n\nSome **bold**, *italic*, ~~struck~~, `code` and [a link](https://a.be).",
    "**all *of* it** and ***both***",
    "**[bold link](https://a.be)** then [a **bold** word](https://a.be) and **`code`**",
    "- a\n- b\n  - c\n    - d\n- e",
    "1. a\n2. b\n   1. c\n\n   second paragraph",
    "3. three\n4. four",
    "- [ ] to do\n- [x] done\n  - [ ] under\n- [ ]\n- [ ] last",
    "- plain\n\n- [ ] with a box",
    "- one list\n\n* another\n\n- a third",
    "> quoted\n>\n> more\n\n---\n\n```js\nlet x = 1;\n\nlet y;\n```",
    "a\n\n\n\nb",
  ])("keeps what the editor knows: %j", (markdown) => {
    expect(again(markdown)).toBe(markdown);
  });

  it.each([
    "snake_case_name, 2*3*4, ~5 or ~6 €, C:\\dir\\file, a < b & c > d &amp; [x]",
    "https://ex.org/a_b_c?x=1&y=2, www.a.be and me@a.be.",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "<b>no</b> <script>alert(1)</script>\n<div>x</div>",
    "![image](https://a.be/c.png) [ref][1]\n\n[1]: https://a.be",
    "[x](javascript:alert(1)) [y](/relative)",
    "#tag\n+32 2 555 55 55\n--\nAlex",
  ])("leaves the rest as it was typed: %j", (markdown) => {
    expect(again(markdown)).toBe(markdown);
  });

  it.each(["# not a title", "- not a list", "1. no", "> no", "**no**", "`no`", "[no](https://a.be)", "---", "+ no", "a\n- b", "```", "~~no~~", "https://a.be", "[ ] no", "back\\*slash"])("keeps typed signs as text: %j", (text) => {
    const content: DocNode[] = text.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), { type: "text", text: line }]);
    const inParagraph: DocNode = { type: "doc", content: [{ type: "paragraph", content }] };
    expect(toDoc(toMarkdown(inParagraph))).toEqual(inParagraph);
    const inItem: DocNode = { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content }] }] }] };
    expect(toDoc(toMarkdown(inItem))).toEqual(inItem);
  });

  it("puts spaces outside of the marks, and drops empty ends", () => {
    const doc: DocNode = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "word ", marks: [{ type: "bold" }] }, { type: "text", text: "next" }] },
        { type: "paragraph" },
      ],
    };
    expect(toMarkdown(doc)).toBe("**word** next");
    expect(toMarkdown(toDoc(""))).toBe("");
  });

  it("writes codes and links with special characters", () => {
    for (const markdown of ["``a`b``", "`` `a` ``", "[a](<https://a.be/(x)> \"T\")", "````\n```\n````"]) expect(again(markdown)).toBe(markdown);
  });

  it("gives the first line of a description", () => {
    expect(firstLine("\n## Plan\ntext")).toBe("Plan");
    expect(firstLine("- [ ] **Call** Bob")).toBe("**Call** Bob");
    expect(firstLine("---\n1. One")).toBe("One");
    expect(firstLine("**Bold** start")).toBe("**Bold** start");
    expect(firstLine("")).toBe("");
  });
});

describe("ticked", () => {
  it("counts the checkboxes the editor shows, nested ones too", () => {
    expect(ticked("- [x] Ask for a copy\n- [ ] Put it in the Drive\n\n## Steps\n1. Go there")).toEqual({ done: 1, total: 2 });
    expect(ticked("* [X] Pack\n  - [x] Shoes\n  - [ ] Coat\n- [ ]")).toEqual({ done: 2, total: 4 });
  });
  it("has nothing to say without a checkbox", () => {
    for (const text of ["", "Just text", "- a list", "see [x] and [ ] here", "```\n- [ ] code\n```"]) expect(ticked(text)).toBeNull();
  });
});
