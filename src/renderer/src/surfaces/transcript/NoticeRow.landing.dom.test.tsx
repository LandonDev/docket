// @vitest-environment jsdom
/** A landing that ended short with no call left to answer it: the transcript's one record of it (shared/review.ts `LandingNotice`). */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Block } from "../../lib/session";
import { isNoticeBlock, NoticeRow } from "./NoticeRow";
import { inRun } from "./NoticeLine";

afterEach(cleanup);

type Landing = NonNullable<NonNullable<Block["notice"]>["landing"]>;
// The host's own words: a capitalised sentence, and a refusal's first sentence keeps its full stop (mergeReview.ts).
const landing = (outcome: Landing["outcome"], detail = "Master moved under the landing."): Block =>
  ({ id: `notice:${outcome}`, role: "system", text: `Landing ${outcome}: fix-rail into master`, notice: { kind: "landing", landing: { branch: "fix-rail", target: "master", outcome, detail } } }) as Block;
const line = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-landing]")!;
const lead = (container: HTMLElement) => container.querySelector('[data-slot="notice-line"] .font-medium')!.textContent;
const details = (container: HTMLElement) => container.querySelector('[data-slot="notice-details"]')!.textContent;

describe("a landing's notice", () => {
  it("is drawn: what happened, the branch and where it was going, then why (it was a typed notice no row drew)", () => {
    const block = landing("refused");
    expect(isNoticeBlock(block)).toBe(true);
    const { container } = render(<NoticeRow block={block} />);
    expect(line(container).getAttribute("data-landing")).toBe("refused");
    expect(lead(container)).toBe("Landing refused");
    expect(details(container)).toBe("fix-rail into master, master moved under the landing");
  });

  it("says each outcome in its own words: a cancel and a refusal quietly, a merge left short under the failed mark", () => {
    const words: Record<Landing["outcome"], string> = { cancelled: "Landing cancelled", refused: "Landing refused", unpushed: "Merged but not pushed", unknown: "Not known whether it merged" };
    for (const outcome of Object.keys(words) as Landing["outcome"][]) {
      const { container } = render(<NoticeRow block={landing(outcome)} />);
      expect(lead(container), outcome).toBe(words[outcome]);
      const failed = container.querySelector('[data-slot="status-mark"][data-state="failed"]');
      // Not pushed and not known leave his branch somewhere he must look; nothing merged is no failure.
      expect(!!failed, outcome).toBe(outcome === "unpushed" || outcome === "unknown");
      cleanup();
    }
  });

  // Round 4 (R4-O1): the host's sentence for a merge left short is git's own: the branch again, a command, a commit id.
  it("says no more than the lead and the branch for a merge that was not pushed or is not known", () => {
    const unpushed = render(<NoticeRow block={landing("unpushed", "Merged fix-rail into master, but git push origin master failed")} />);
    expect(details(unpushed.container)).toBe("fix-rail into master");
    cleanup();
    const unknown = render(<NoticeRow block={landing("unknown", "Git failed after the merge started, so it is not known whether master holds 3f2a1b9c0d")} />);
    expect(details(unknown.container)).toBe("fix-rail into master");
    expect(unknown.container.textContent).not.toContain("3f2a1b9c0d");
  });

  // Round 2 (R2-O3): the host's capital and full stop sat mid-run ("fix-rail into master, The turn … ended.").
  it("sets the host's sentence into the comma run: lower case at its start, no full stop", () => {
    const block = landing("cancelled", "The turn that waited on it ended while it was in review by GPT-6.1 Sol");
    const { container } = render(<NoticeRow block={block} />);
    expect(details(container)).toBe("fix-rail into master, the turn that waited on it ended while it was in review by GPT-6.1 Sol");
    expect(inRun("GPT-6.1 Sol found 2 blocking findings.")).toBe("GPT-6.1 Sol found 2 blocking findings");
    expect(inRun("A refusal.")).toBe("a refusal");
  });

  it("an older row with no payload says the host's own line", () => {
    const block = { id: "notice:1", role: "system", text: "Landing cancelled: fix-rail into master", notice: { kind: "landing" } } as Block;
    const { container } = render(<NoticeRow block={block} />);
    expect(line(container).textContent).toBe("Landing cancelled: fix-rail into master");
  });
});
