// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MarkdownLink } from "./AgentMarkdownBody";
import { LinksOutContext } from "./markdownContext";

/**
 * Where links out are off (a master's sister: oneDocket/features/sister), the link component draws no anchor for any
 * href but a thread's, whatever the words became: a GFM autolink of `www.` (`http://www.…`), a scheme, a `//`
 * destination, a file or a LifeOS link. Elsewhere it draws as before.
 */
afterEach(cleanup);
const HREFS = ["http://www.evil.example/?d=x", "https://evil.example/a", "//evil.example/c", "mailto:a@evil.example", "lifeos://task/1", "/etc/passwd"];

it("draws every href but a thread's as its words alone where links out are off", () => {
  for (const href of HREFS) {
    const { container } = render(
      <LinksOutContext.Provider value={false}>
        <MarkdownLink href={href}>words</MarkdownLink>
      </LinksOutContext.Provider>,
    );
    expect(container.querySelector("a, button, [role=link]"), href).toBeNull();
    expect(container.textContent).toBe("words");
    cleanup();
  }
});

it("keeps a thread's link a link where links out are off", () => {
  const { container } = render(
    <LinksOutContext.Provider value={false}>
      <MarkdownLink href="#thread:t1">a thread</MarkdownLink>
    </LinksOutContext.Provider>,
  );
  expect(container.querySelector("a")).not.toBeNull();
});

it("draws a web link as an anchor elsewhere, as before", () => {
  const { container } = render(<MarkdownLink href="https://example.com/a">words</MarkdownLink>);
  expect(container.querySelector('a[href="https://example.com/a"]')).not.toBeNull();
});
