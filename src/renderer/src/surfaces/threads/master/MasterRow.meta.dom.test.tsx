import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionStore } from "../../../lib/tcserver/store";
import { FakeMetaLink } from "../../../test/fakeMetaLink";
import { MasterRow } from "./MasterRow";
import { modelMarkName, modelMarkTip } from "../ModelMark";
import { standInMeta, type BoardRowRef } from "./useMasterModel";

/** A board row on a Meta model draws Meta's mark in the harness's place
 *  and names the maker and the harness in the tip. */

const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };
const ref = (fallback: BoardRowRef["fallback"]): BoardRowRef => ({
  key: fallback!.id,
  id: fallback!.id,
  planId: null,
  group: "working",
  wait: null,
  at: 0,
  until: 0,
  environmentId: fallback!.environmentId,
  fallback,
  override: null,
});

describe("a board row on a Meta model", () => {
  beforeEach(async () => {
    sessionStore.reset();
    sessionStore.attach(new FakeMetaLink());
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    sessionStore.reset();
  });

  it("names Meta and the harness in the tip, and the claude lane by its title", () => {
    expect(modelMarkName("claude", "muse-spark-1.3")).toBe("Muse Spark 1.3");
    expect(modelMarkTip({ provider: "codex", model: "muse-wonder-1.0", reasoning: "minimal" })).toBe(
      "Meta Muse Wonder 1.0 on Codex, minimal effort",
    );
    expect(modelMarkTip({ provider: "claude", model: "muse-spark-1.3", reasoning: "medium" })).toBe(
      "Meta Muse Spark 1.3 on Claude Code, medium effort",
    );
    expect(modelMarkTip({ provider: "claude", model: "claude-opus-5-5", reasoning: "high" })).toBe("Claude Opus 5.5, high effort");
  });
});

describe("a board row's model mark", () => {
  afterEach(cleanup);

  it("the model mark yields with the same delay as the actions arrive; a live row's clock is never under them", () => {
    const meta = standInMeta({ sessionId: "w", environmentId: "local", title: "Wonder", status: "running", provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, "m");
    const { container } = render(<MasterRow masterId="m" rowRef={ref(meta)} landed={false} host={null} onOpen={() => {}} menu={menu} />);
    const mark = container.querySelector("[data-model]")!.className;
    const clock = container.querySelector("[data-clock]")!.className;
    const actions = container.querySelector("[data-actions]")!.className;
    expect(mark).toContain("group-hover:opacity-0");
    // The actions stand over the Model column alone: the clock and the figures stay.
    expect(clock).not.toContain("group-hover:opacity-0");
    expect(container.querySelector("[data-actions]")!.parentElement!.hasAttribute("data-model-column")).toBe(true);
    expect(actions).toContain("group-hover:opacity-100");
    for (const cls of [mark, actions]) {
      expect(cls).toContain("group-hover:delay-(--delay-hover)");
      expect(cls).toContain("group-focus-visible:delay-(--dur-instant)");
      expect(cls).toContain("group-has-focus-visible:delay-(--dur-instant)");
      expect(cls).toContain("duration-(--dur-fast)");
      // Reduced motion keeps the fade (the actions' pointer turning on with it).
      expect(cls).toMatch(/motion-reduce:transition-(opacity|\[opacity,pointer-events\])/);
      // A click on the row holds neither.
      expect(cls).not.toContain("focus-within");
    }
    expect(actions).toContain("pointer-events-none");
    // Nothing acts before it shows: the pointer waits the same delay as the fade.
    expect(actions).toContain("transition-[opacity,pointer-events]");
    expect(actions).toContain("transition-discrete");
  });

});
