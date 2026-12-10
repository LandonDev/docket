// @vitest-environment jsdom
/**
 * The HTML parser lands after first paint (lib/rehypeRawLazy.ts): a row drawn before it with a `<` in its text
 * draws again, once, and a row with none is left as it is.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { provideRaw } from "../lib/rehypeRawLazy";
import { AgentMarkdown } from "./AgentMarkdown";

const parser = ((tree: unknown) => tree) as unknown as Parameters<typeof provideRaw>[0];
const drawn = (root: HTMLElement) => root.querySelector("[data-streamdown]");

beforeEach(() => provideRaw(null));
afterEach(() => {
  cleanup();
  provideRaw(null);
});

describe("a row when the HTML parser lands", () => {
  it("draws again when its text has a tag to parse", () => {
    const view = render(<AgentMarkdown text="Some <b>bold</b> text." />);
    const before = drawn(view.container);
    expect(before).not.toBeNull();
    act(() => provideRaw(parser));
    const after = drawn(view.container);
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    // Once: a later render keeps the tree it drew.
    view.rerender(<AgentMarkdown text="Some <b>bold</b> text." />);
    expect(drawn(view.container)).toBe(after);
  });

  it("keeps its tree when its text has none", () => {
    const view = render(<AgentMarkdown text="Plain text, nothing to parse again." />);
    const before = drawn(view.container);
    act(() => provideRaw(parser));
    expect(drawn(view.container)).toBe(before);
  });

  it("keeps its tree when it mounted after the parser", () => {
    provideRaw(parser);
    const view = render(<AgentMarkdown text="Some <b>bold</b> text." />);
    const before = drawn(view.container);
    view.rerender(<AgentMarkdown text="Some <b>bold</b> text, and more." />);
    expect(drawn(view.container)).toBe(before);
  });
});
