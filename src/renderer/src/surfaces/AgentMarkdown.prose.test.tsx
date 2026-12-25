// @vitest-environment jsdom
/**
 * AgentMarkdown's prose on the real streamdown pipeline (the dom project
 * stubs streamdown out, so this runs in the node project with jsdom per
 * file, like AgentMarkdown.cache.test.tsx): the size classes and the one
 * inline-code pill.
 */
import "../test/domSetup";

if (typeof Element.prototype.scrollTo !== "function") {
  Element.prototype.scrollTo = () => {};
}
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/highlight", () => ({
  highlight: () => Promise.resolve(null),
  highlightCached: () => undefined,
}));

// The file menu reads the editor config through the preload bridge.
vi.mock("./FileRefMenu", () => ({ FileRefMenu: ({ children }: { children: unknown }) => children }));

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AgentMarkdown } from "./AgentMarkdown";

afterEach(cleanup);

describe("AgentMarkdown prose", () => {
  it("a document reads at 15/24 with one size and one leading, a caller's leading no longer losing to a string join", () => {
    const doc = render(<AgentMarkdown text="Hello" size="document" className="mt-6 leading-[1.6]" />);
    const classes = (doc.container.querySelector(".agent-markdown")?.className ?? "").split(/\s+/);
    expect(classes.filter((c) => /^text-(sm|base|\[\d+px\])$/.test(c))).toEqual(["text-[15px]"]);
    // cn() merges: the caller's leading wins over the size's, and there is one.
    expect(classes.filter((c) => c.startsWith("leading-"))).toEqual(["leading-[1.6]"]);
    expect(classes).toContain("is-document");
    doc.unmount();
    const plain = render(<AgentMarkdown text="Hello" size="document" />);
    const own = (plain.container.querySelector(".agent-markdown")?.className ?? "").split(/\s+/);
    expect(own.filter((c) => c.startsWith("leading-"))).toEqual(["leading-6"]);
  });

  it("inline code naming a file is a plain pill that opens the file", () => {
    const onOpenFile = vi.fn();
    const view = render(<AgentMarkdown text="See `src/lib/a.ts` here." cwd="/repo" onOpenFile={onOpenFile} />);
    const code = view.container.querySelector("code")!;
    expect(code.textContent).toBe("src/lib/a.ts");
    expect(code.getAttribute("role")).toBe("link");
    expect(code.querySelector("svg, img")).toBeNull();
    expect(code.className).toContain("bg-muted");
    fireEvent.click(code);
    expect(onOpenFile).toHaveBeenCalledWith("/repo/src/lib/a.ts", undefined);
  });

  it("an inline file link takes focus-ring, and the one ring names every link role", () => {
    const view = render(<AgentMarkdown text="See `src/lib/a.ts` here." cwd="/repo" onOpenFile={vi.fn()} />);
    const code = view.container.querySelector("code")!;
    expect(code.getAttribute("tabindex")).toBe("0");
    expect(code.className.split(/\s+/)).toContain("focus-ring");
    const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");
    const ring = css.slice(css.indexOf(".focus-ring:focus-visible,"), css.indexOf("outline: 2px solid var(--color-accent)"));
    expect(ring).toContain('[role="link"]:focus-visible');
  });

  it("plain inline code is not a link", () => {
    const view = render(<AgentMarkdown text="Run `bun test` now." cwd="/repo" onOpenFile={vi.fn()} />);
    const code = view.container.querySelector("code")!;
    expect(code.getAttribute("role")).toBeNull();
    expect(code.getAttribute("tabindex")).toBeNull();
  });

  it("a pill never splits into two halves: short code stays whole, long code wraps as whole pills", () => {
    const short = render(<AgentMarkdown text="Run `bun test cart` now." />);
    const pill = short.container.querySelector("code")!;
    expect(pill.className).toContain("box-decoration-clone");
    expect(pill.className).toContain("whitespace-nowrap");
    short.unmount();
    const long = render(<AgentMarkdown text={"See `" + "x".repeat(60) + "` there."} />);
    const wide = long.container.querySelector("code")!;
    expect(wide.className).toContain("box-decoration-clone");
    expect(wide.className).not.toContain("whitespace-nowrap");
  });

  it("carries the hooks the stylesheet sets the rhythm by, and a plain fence has no header", () => {
    const text = [
      "# One", "", "Text.", "", "#### Four", "", "> quoted", "", "- a", "  - b", "", "1. c", "", "---", "",
      "```", "plain", "```", "", "```ts", "const a = 1;", "```", "",
    ].join("\n");
    const { container } = render(<AgentMarkdown text={text} />);
    for (const hook of ["heading-1", "heading-4", "blockquote", "unordered-list", "ordered-list", "list-item", "horizontal-rule"]) {
      expect(container.querySelector(`[data-streamdown="${hook}"]`), hook).not.toBeNull();
    }
    const blocks = [...container.querySelectorAll('[data-streamdown="code-block"]')];
    expect(blocks).toHaveLength(2);
    expect(blocks[0].querySelector('[data-streamdown="code-block-header"]')).toBeNull();
    expect(blocks[1].querySelector('[data-streamdown="code-block-header"]')?.textContent).toContain("ts");
  });

  it("a task list's items carry the class the stylesheet takes their bullet off by", () => {
    const { container } = render(<AgentMarkdown text={"- [ ] write it\n- [x] test it\n"} />);
    const items = [...container.querySelectorAll("li")];
    expect(items).toHaveLength(2);
    for (const li of items) {
      expect(li.classList.contains("task-list-item")).toBe(true);
      expect(li.querySelector('input[type="checkbox"]')).not.toBeNull();
    }
    expect(container.querySelector("ul")?.classList.contains("contains-task-list")).toBe(true);
  });
});

it.each([
  ["docs/box.md:12:3", "/repo/docs/box.md", 12, 3],
  ["file:///tmp/a.md#L9", "/tmp/a.md", 9, undefined],
  ["sandbox:src/main.ts:4", "/repo/src/main.ts", 4, undefined],
  ["sandbox:/tmp/a.md:8", "/tmp/a.md", 8, undefined],
  ["~/Desktop/report.pdf:2", "~/Desktop/report.pdf", 2, undefined],
] as const)("opens %s only through the thread opener", (href, path, line, column) => {
  const onOpenFile = vi.fn();
  const view = render(<AgentMarkdown text={`[open](${href})`} cwd="/repo" onOpenFile={onOpenFile} />);
  expect(view.container.querySelector("a[href]")).toBeNull();
  fireEvent.click(view.getByRole("link", { name: "open" }));
  expect(onOpenFile).toHaveBeenCalledWith(path, { line, column });
});
