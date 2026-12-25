// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { foldPlaceholderDOM } from "./editorChrome";

describe("the fold gutter and placeholder", () => {
  it("draws the folded placeholder with its name for screen readers and no title, and unfolds on click", () => {
    const onclick = vi.fn();
    const placeholder = foldPlaceholderDOM(null as never, onclick);
    expect(placeholder.className).toBe("cm-foldPlaceholder");
    expect(placeholder.getAttribute("aria-label")).toBe("folded code");
    expect(placeholder.hasAttribute("title")).toBe(false);
    placeholder.click();
    expect(onclick).toHaveBeenCalledOnce();
  });

});
