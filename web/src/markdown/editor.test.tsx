import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { toHref } from "./Editor";
import { paste } from "../test/paste";
import { MarkdownEditor } from "./MarkdownEditor";
import { MarkdownView } from "./MarkdownView";

const field = () => screen.findByRole("textbox", { name: "Notes" });

describe("MarkdownEditor", () => {
  it("shows Markdown with its shape, and saves nothing when only read", async () => {
    const onSave = vi.fn();
    render(<MarkdownEditor label="Notes" value={"# Plan\n\n- **one**\n- two\n\nsnake_case"} onSave={onSave} />);
    const text = await field();
    expect(text.querySelector("h1")).toHaveTextContent("Plan");
    expect(text.querySelector("li strong")).toHaveTextContent("one");
    act(() => text.focus());
    act(() => text.blur());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves a ticked box at once", async () => {
    const onSave = vi.fn();
    render(<MarkdownEditor label="Notes" value={"- [ ] milk\n- [x] bread"} onSave={onSave} />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "milk" }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith("- [x] milk\n- [x] bread"));
  });

  it("formats with the buttons and saves when left", async () => {
    const onSave = vi.fn();
    render(<MarkdownEditor label="Notes" value="Milk" onSave={onSave} />);
    const text = await field();
    act(() => text.focus());
    await userEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(screen.getByRole("button", { name: "Checklist" })).toHaveAttribute("aria-pressed", "true");
    act(() => text.blur());
    await vi.waitFor(() => expect(onSave).toHaveBeenLastCalledWith("- [ ] Milk"));
    act(() => text.focus());
    await userEvent.click(screen.getByRole("button", { name: "Heading" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Heading 2" }));
    expect(onSave).toHaveBeenCalledOnce(); // the menu does not leave the text
  });

  it("takes the shape of pasted Markdown, and hands over pasted files", async () => {
    const onChange = vi.fn();
    const onFiles = vi.fn();
    render(<MarkdownEditor label="Notes" value="" onChange={onChange} onFiles={onFiles} />);
    const text = await field();
    paste(text, "## Buy\n\n- [ ] milk");
    expect(onChange).toHaveBeenLastCalledWith("## Buy\n\n- [ ] milk");
    const file = new File(["x"], "x.png");
    paste(text, "", [file]);
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  it.each(["2 * 3 * 4", "a ** b ** c", "a _ b _ c", "a ~~ b ~~ c"])("keeps the signs of a pasted %s", async (typed) => {
    const onChange = vi.fn();
    render(<MarkdownEditor label="Notes" value="" onChange={onChange} />);
    const text = await field();
    paste(text, typed);
    expect(text).toHaveTextContent(typed);
    expect(text.querySelector("em, strong, s")).toBeNull();
  });

  it("keeps the text when its panel closes, and shows a value changed elsewhere", async () => {
    const onSave = vi.fn();
    const { rerender, unmount } = render(<MarkdownEditor label="Notes" value="one" onSave={onSave} />);
    const text = await field();
    rerender(<MarkdownEditor label="Notes" value="**two**" onSave={onSave} />);
    await vi.waitFor(() => expect(text.querySelector("strong")).toHaveTextContent("two"));
    paste(text, "three ");
    unmount();
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0][0]).toContain("three");
  });

  it.each(["# T", "- T", "- [ ] T", "> T"])("leaves no sign behind when %s is emptied", async (value) => {
    const onSave = vi.fn();
    render(<MarkdownEditor label="Notes" value={value} autoFocus onSave={onSave} />);
    const text = await field();
    act(() => text.focus());
    fireEvent.keyDown(text, { key: "Backspace" });
    const block = text.querySelector("h1, li p, blockquote p")!;
    block.textContent = "";
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    act(() => text.blur());
    await vi.waitFor(() => expect(onSave).toHaveBeenLastCalledWith(""));
  });

  it("adds a link", async () => {
    const onChange = vi.fn();
    render(<MarkdownEditor label="Notes" value="" onChange={onChange} />);
    await field();
    await userEvent.click(screen.getByRole("button", { name: "Link" }));
    const address = await screen.findByRole("textbox", { name: "Address" });
    fireEvent.change(address, { target: { value: "example.org/a" } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onChange).toHaveBeenLastCalledWith("[example.org/a](https://example.org/a)");
  });

  it("reads an address as typed, and refuses other protocols", () => {
    expect(toHref(" example.org ")).toBe("https://example.org");
    expect(toHref("localhost:8000")).toBe("https://localhost:8000");
    expect(toHref("a@b.co")).toBe("mailto:a@b.co");
    expect(toHref("http://a.b")).toBe("http://a.b");
    for (const bad of ["", "two words", "javascript:alert(1)", "file:x"]) expect(toHref(bad)).toBeNull();
  });
});

describe("MarkdownView", () => {
  it("renders every block, and never HTML nor unsafe links", () => {
    const { container } = render(<MarkdownView text={"# T\n\n1. a\n\n> q\n\n---\n\n```\ncode\n```\n\n- [ ] box\n\n*i* ~~s~~ `c` [l](https://a.be) [x](javascript:alert(1)) <img src=x onerror=alert(1)>"} />);
    for (const tag of ["h1", "ol li", "blockquote", "hr", "pre code", "em", "s"]) expect(container.querySelector(tag)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "box" })).toBeDisabled();
  });

  it("ticks its boxes when it may", async () => {
    function Host() {
      const [text, setText] = useState("- [ ] a\n  - [ ] b");
      return (
        <>
          <MarkdownView text={text} onChange={setText} />
          <output>{text}</output>
        </>
      );
    }
    render(<Host />);
    await userEvent.click(screen.getByRole("checkbox", { name: "b" }));
    expect(screen.getByRole("status").textContent).toBe("- [ ] a\n  - [x] b");
  });
});
