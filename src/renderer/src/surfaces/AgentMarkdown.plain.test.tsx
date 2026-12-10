// @vitest-environment jsdom
/**
 * Plain prose draws at once with no worker and no renderer chunk
 * (AgentMarkdown.tsx `plainParagraphs`), in exactly the markup the real
 * streamdown pipeline gives it. Node project with jsdom per file, as
 * AgentMarkdown.prose.test.tsx: the dom project stubs streamdown out.
 */
import "../test/domSetup";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/highlight", () => ({
  highlight: () => Promise.resolve(null),
  highlightCached: () => undefined,
}));
vi.mock("./FileRefMenu", () => ({ FileRefMenu: ({ children }: { children: unknown }) => children }));

import { AgentMarkdown, plainParagraphs } from "./AgentMarkdown";
import { MarkdownBody } from "./AgentMarkdownBody";
import { createStreamReveal } from "../lib/streamReveal";
import { cn } from "../lib/cn";

afterEach(cleanup);

const ROOT = cn("agent-markdown min-w-0 wrap-break-word font-sans", "text-sm leading-[22px]");

/** What AgentMarkdown draws for a settled text, and what streamdown draws for it. */
async function both(text: string) {
  const fast = render(<AgentMarkdown text={text} />).container.innerHTML;
  cleanup();
  const view = render(
    <div className="min-w-0">
      <MarkdownBody text={text} settled reveal={createStreamReveal()} className={ROOT} />
    </div>,
  );
  await waitFor(() => expect(view.container.querySelector(".agent-markdown")?.children.length).toBeGreaterThan(0));
  const slow = view.container.innerHTML;
  cleanup();
  return { fast, slow };
}

describe("plain prose", () => {
  it("takes words, punctuation and soft breaks, and nothing markdown would read", () => {
    expect(plainParagraphs("One line\nsoft break.\n\nSecond para.")).toEqual(["One line\nsoft break.", "Second para."]);
    expect(plainParagraphs("\n\nTrimmed, it's fine (really)!\n")).toEqual(["Trimmed, it's fine (really)!"]);
    for (const text of [
      "",
      "a *b*",
      "a `b`",
      "see [x](y)",
      "# heading",
      "a <b>",
      "a &amp; b",
      "a\\b",
      "x | y",
      "~~gone~~",
      "a_b",
      "$x$",
      "mail me@x.com",
      "go to www.x.com",
      "https://x.com",
      "- item",
      "+ item",
      "1. item",
      "2) item",
      "Title\n===",
      "  indented",
      "trailing  \nbreak",
      "tab\there",
      "carriage\r\nreturn",
      "a\n \nb",
    ]) {
      expect(plainParagraphs(text), JSON.stringify(text)).toBeNull();
    }
  });

  it("draws streamdown's markup byte for byte", async () => {
    for (const text of [
      "Hello",
      "One line\nsoft break.\n\nSecond para.",
      "Done. The tests pass, and the build is green.",
      "\n\nIt's 3.5 times faster; 42 of 50 (84%) passed!\n\n\n\nNext: ship it?",
      "Café, naïve, 日本語 — and emoji 🎉.",
    ]) {
      const { fast, slow } = await both(text);
      expect(fast, JSON.stringify(text)).toBe(slow);
    }
  });

  it("matches streamdown on random plain texts", async () => {
    const pieces = ["word", "Word", "it's", "3.5", "50%", "(a)", "a,", "b.", "c!", "d?", "e:", "f;", '"q"', "é", "—", "/", "x-y", "9"];
    let seed = 7;
    const next = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    let tried = 0;
    while (tried < 40) {
      const lines = Array.from({ length: 1 + next(5) }, () => Array.from({ length: 1 + next(6) }, () => pieces[next(pieces.length)]).join(" "));
      const text = lines.map((line, i) => (i && next(3) === 0 ? "\n\n" : i ? "\n" : "") + line).join("");
      if (!plainParagraphs(text)) continue;
      tried++;
      const { fast, slow } = await both(text);
      expect(fast, JSON.stringify(text)).toBe(slow);
    }
  });

  it("asks the parse worker nothing", async () => {
    const parse = await import("../lib/markdownParse");
    const spy = vi.spyOn(parse, "useMarkdownReady");
    render(<AgentMarkdown text="Just words." />);
    expect(spy).toHaveBeenCalledWith("Just words.", false);
  });
});
