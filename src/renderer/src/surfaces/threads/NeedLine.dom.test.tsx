// @vitest-environment jsdom
/** The need in a turn's row is as quiet as the need at rest: held sends muted, an ask or a failure in its state's
 *  colour, and every cut word keeps a tip. */
import { cleanup, render, screen } from "@testing-library/react";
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
