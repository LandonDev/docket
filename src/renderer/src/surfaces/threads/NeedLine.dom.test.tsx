// @vitest-environment jsdom
/** The need in a turn's row is as quiet as the need at rest: held sends muted, an ask or a failure in its state's
 *  colour, and every cut word keeps a tip. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/tip", () => ({
  TruncateTip: ({ text, children }: { text: string; children: React.ReactNode }) => <span data-tip={text}>{children}</span>,
}));

import { statusToneClass } from "../../components/ui/status";
import { NeedLine, type NeedTone } from "./NeedLine";

afterEach(cleanup);

const turn = (tone: NeedTone, words: string) => {
  render(<NeedLine turn tone={tone} words={words} label={`Open ${words}`} onOpen={() => {}} />);
  return screen.getByRole("button", { name: `Open ${words}` });
};

describe("NeedLine in a turn's row", () => {
  it("says held sends in muted words, as the line at rest does", () => {
    const button = turn("held", "2 mails to send");
    expect(button.className).toContain("text-muted-foreground");
    expect(button.className).not.toContain("text-foreground");
    expect(button.textContent).toBe("2 mails to send");
  });

  it("keeps an ask amber and a failure red, the word said once", () => {
    const ask = turn("asks", "An agent has a question");
    expect(ask.className).toContain(statusToneClass("waiting"));
    expect(ask.textContent).toBe("An agent has a question");
    cleanup();
    const failed = turn("failed", "Couldn't send");
    expect(failed.className).toContain(statusToneClass("failed"));
    expect(failed.textContent).toBe("Couldn't send");
  });

  it("gives every tone's words a tip for when they are cut", () => {
    for (const tone of ["held", "asks", "failed"] as const) {
      const button = turn(tone, "An agent has a question");
      expect(button.querySelector("[data-tip]")?.getAttribute("data-tip")).toBe("An agent has a question");
      expect(button.querySelector("[data-tip] > span")?.className).toContain("truncate");
      cleanup();
    }
  });
});

describe("NeedLine where the layout's rows say Needs you", () => {
  const rest = (tone: NeedTone, words: string, over: Partial<Parameters<typeof NeedLine>[0]> = {}) =>
    render(<NeedLine named tone={tone} words={words} label="Do it" onOpen={() => {}} clear={<i data-testid="clear" />} {...over} />);
  const line = () => document.querySelector("[data-need]")!;

  it("says the state as the row does: Needs you in amber for sends and asks, Failed in red for a turn that failed", () => {
    rest("held", "2 mails to send");
    expect(line().querySelector('[data-state="waiting"]')?.textContent).toBe("Needs you2 mails to send");
    cleanup();
    rest("asks", "It asked you a question");
    expect(line().querySelector('[data-state="waiting"]')?.textContent).toBe("Needs youIt asked you a question");
    cleanup();
    rest("ended", "The provider refused");
    expect(line().querySelector('[data-state="failed"]')?.textContent).toBe("FailedThe provider refused");
    cleanup();
    rest("ended", "");
    expect(line().querySelector('[data-state="failed"]')?.textContent).toBe("Failed");
    cleanup();
    rest("failed", "Couldn't send");
    expect(line().querySelector('[data-state="failed"]')?.textContent).toBe("Couldn't send");
  });

  it("stands Clear before the press at the row's end, in sight with no hover, and the press says its word", () => {
    rest("ended", "Out of room", { press: "Show" });
    const press = screen.getByRole("button", { name: "Do it" });
    expect(press.textContent).toBe("Show");
    expect(press.previousElementSibling).toBe(screen.getByTestId("clear"));
    for (let at: Element | null = screen.getByTestId("clear"); at && at !== document.body; at = at.parentElement)
      expect(at.className).not.toMatch(/opacity-0|invisible|hidden/);
  });

  it("stands Clear after the need's button in a turn's row", () => {
    rest("asks", "It asked you a question", { turn: true });
    expect(line().tagName).toBe("BUTTON");
    expect(line().textContent).toBe("It asked you a question");
    expect(line().nextElementSibling).toBe(screen.getByTestId("clear"));
  });

  it("tells the press where it came from, and whether a key made it", () => {
    const onOpen = vi.fn();
    rest("asks", "It asked you a question", { onOpen });
    const press = screen.getByRole("button", { name: "Do it" });
    fireEvent.click(press, { detail: 1 });
    expect(onOpen).toHaveBeenLastCalledWith(press, false);
    fireEvent.click(press, { detail: 0 });
    expect(onOpen).toHaveBeenLastCalledWith(press, true);
  });

  it("keeps the old app's line as it was: held sends muted with the Outbox's glyph, no state word", () => {
    render(<NeedLine tone="held" words="2 mails to send" label="Open 2 mails to send" onOpen={() => {}} />);
    expect(line().textContent).toBe("2 mails to sendOpen");
    expect(line().querySelector("[data-state]")).toBeNull();
  });
});
