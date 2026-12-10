// @vitest-environment jsdom
/**
 * A mermaid diagram's redraw (R1-O8): a change of theme draws it again, and the drawn picture stays until the new one
 * replaces it, never dropping to a bone (which would make the transcript jump by the picture's height and back).
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { draws, scheme } = vi.hoisted(() => ({
  draws: [] as ((svg: string) => void)[],
  scheme: { value: "dark" as "dark" | "light" },
}));

vi.mock("./mermaidPlugin", () => ({
  createLazyMermaidPlugin: () => ({
    getMermaid: () => ({ render: () => new Promise<{ svg: string }>((done) => draws.push((svg) => done({ svg }))) }),
  }),
}));
vi.mock("../hooks/useColorScheme", () => ({ useColorScheme: () => scheme.value }));

import { MermaidBlock } from "./AgentMarkdownBody";

afterEach(() => {
  cleanup();
  draws.length = 0;
});

describe("a mermaid diagram", () => {
  it("keeps the drawn picture while a change of theme draws it again", async () => {
    const view = render(<MermaidBlock code="graph TD; A-->B" incomplete={false} />);
    await act(async () => draws.shift()!("<svg data-drawn='dark'></svg>"));
    expect(view.container.querySelector("[data-drawn=dark]")).not.toBeNull();
    scheme.value = "light";
    view.rerender(<MermaidBlock code="graph TD; A-->B" incomplete={false} />);
    // The new drawing is on its way: the old picture stands, and no bones do.
    expect(draws).toHaveLength(1);
    expect(view.container.querySelector("[data-drawn=dark]")).not.toBeNull();
    expect(view.container.querySelector("[data-bones]")).toBeNull();
    await act(async () => draws.shift()!("<svg data-drawn='light'></svg>"));
    expect(view.container.querySelector("[data-drawn=light]")).not.toBeNull();
    expect(view.container.querySelector("[data-drawn=dark]")).toBeNull();
    scheme.value = "dark";
  });
});
