// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Block } from "../../lib/session";
import { ActivityThinkingRow } from "./ThinkingRow";

const thought = (over: Partial<Block> = {}): Block => ({
  id: "r1",
  role: "reasoning",
  text: "I read the file. Now I check the tests.",
  startedAt: 10_000,
  doneTs: 14_000,
  ...over,
});

afterEach(cleanup);

describe("ActivityThinkingRow", () => {
  it("is the whole thought, readable at once: no Thought word, no button, no chevron, no duration", () => {
    const view = render(<ActivityThinkingRow block={thought()} />);
    expect(view.container.textContent).toBe("I read the file. Now I check the tests.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(view.container.querySelector("svg.rotate-90, [aria-expanded]")).toBeNull();
    expect(view.container.textContent).not.toMatch(/for \d|\d+s/);
    expect(view.container.querySelector("[data-slot=working-text]")).toBeNull();
  });

});
