// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { composerOnScreen } from "./shownSubagent";

/** The focus-composer key, while a subagent shows in the thread's place: its composer takes the caret. */
describe("composerOnScreen", () => {
  const seat = (inert: boolean, column: boolean) => {
    document.body.innerHTML = `<div data-watching="t1"><div data-thread-own ${inert ? "inert" : ""}><div data-composer-input id="own"></div></div>${column ? '<div data-watch-column="kid"><div data-composer-input id="kid"></div></div>' : ""}</div>`;
    return document.getElementById("own")!;
  };
  it("hands a thread's field under a subagent's view to the subagent's composer", () => {
    expect(composerOnScreen(seat(true, true))?.id).toBe("kid");
  });
  it("keeps a field on screen, and one with no subagent's composer to give it to", () => {
    expect(composerOnScreen(seat(false, true))?.id).toBe("own");
    expect(composerOnScreen(seat(true, false))?.id).toBe("own");
    expect(composerOnScreen(null)).toBeNull();
  });
});
