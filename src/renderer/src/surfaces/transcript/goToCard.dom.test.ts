// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { goToQuestion } from "./goToCard";

afterEach(() => {
  document.body.innerHTML = "";
});

const pane = (): { root: HTMLElement; card: HTMLElement } => {
  const root = document.createElement("div");
  root.innerHTML = '<div class="agent-transcript"><div data-slot="question-card"><button>Answer</button></div></div><div data-line></div>';
  document.body.append(root);
  const card = root.querySelector<HTMLElement>('[data-slot="question-card"]')!;
  card.scrollIntoView = vi.fn();
  return { root, card };
};

describe("goToCard", () => {
  it("finds the card from the pane itself, as the top of the pane passes it", () => {
    const { root, card } = pane();
    goToQuestion(root, true);
    expect(card.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
    expect(document.activeElement?.textContent).toBe("Answer");
  });

  it("finds it from a line beside the transcript, and names neither of two panes from their common parent", () => {
    const a = pane();
    goToQuestion(a.root.querySelector<HTMLElement>("[data-line]")!, true);
    expect(a.card.scrollIntoView).toHaveBeenCalledTimes(1);
    const b = pane();
    goToQuestion(document.body, true);
    expect(a.card.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(b.card.scrollIntoView).not.toHaveBeenCalled();
  });
});
