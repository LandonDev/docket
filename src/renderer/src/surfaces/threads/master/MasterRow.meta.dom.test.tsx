import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionStore } from "../../../lib/tcserver/store";
import { FakeMetaLink } from "../../../test/fakeMetaLink";
import { CLOCK_COLUMN_CLASS, MODEL_COLUMN_CLASS, MasterRow, MasterRowView } from "./MasterRow";
import { COLUMNS_CLASS } from "./columns";
import FIXTURES from "./MasterRow.fixtures";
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
const META_PATH = /^M6\.915 4\.03/;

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

  it("draws Meta's mark and the model's name; a GPT row keeps the Codex mark", () => {
    const meta = standInMeta({ sessionId: "w", environmentId: "local", title: "Wonder", status: "running", provider: "codex", model: "muse-wonder-1.0", reasoning: "high" }, "m");
    const gpt = standInMeta({ sessionId: "g", environmentId: "local", title: "Sol", status: "running", provider: "codex", model: "gpt-6.1-sol", reasoning: "high" }, "m");
    const { container } = render(
      <>
        <MasterRow masterId="m" rowRef={ref(meta)} landed={false} host={null} onOpen={() => {}} menu={menu} />
        <MasterRow masterId="m" rowRef={ref(gpt)} landed={false} host={null} onOpen={() => {}} menu={menu} />
      </>,
    );
    const [wonder, sol] = [...container.querySelectorAll("[data-model]")];
    expect(wonder.querySelector("[data-model-name]")?.textContent).toBe("Muse Wonder 1.0");
    expect(wonder.querySelector("[data-model-effort]")?.textContent).toBe("High");
    expect(wonder.querySelector("svg path")?.getAttribute("d")).toMatch(META_PATH);
    expect(sol.querySelector("svg path")?.getAttribute("d") ?? "").not.toMatch(META_PATH);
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

  it("ends with the effort after the model, and a model with none draws the model alone", () => {
    const marks = FIXTURES.map((f) => {
      const { container, unmount } = render(<MasterRowView {...(f.props as Parameters<typeof MasterRowView>[0])} />);
      const mark = container.querySelector("[data-model-column] [data-model]")!;
      const read = [mark.querySelector("[data-model-name]")?.textContent, mark.querySelector("[data-model-effort]")?.textContent ?? null];
      unmount();
      return read;
    });
    expect(marks).toEqual([
      ["Opus 5.5", "High"],
      ["Opus 5.5", "High"],
      ["Opus 5.5", "High"],
      [expect.any(String), "Extra high"],
      ["Opus 5.5", "Low"],
      [expect.any(String), null],
      ["Opus 5.5", "High"],
      ["Opus 5.5", "High"],
      ["Opus 5.5", "High"],
      ["Opus 5.5", "High"],
    ]);
  });

  it("gives the title's width up first: the thread's column is the grid's one that shrinks, Model and Done by keep theirs", () => {
    const { container } = render(<MasterRowView {...(FIXTURES[0].props as Parameters<typeof MasterRowView>[0])} />);
    const title = container.querySelector("[data-row-title]")!;
    expect(title.className.split(/\s+/)).toEqual(expect.arrayContaining(["truncate", "min-w-0"]));
    const columns = container.querySelector("[data-model-column]")!.parentElement!;
    expect(columns.className.split(/\s+/)).toEqual(expect.arrayContaining(COLUMNS_CLASS.split(" ")));
    expect(COLUMNS_CLASS.split(" ")[0]).toBe("grid-cols-[minmax(0,1fr)_124px_112px_96px]");
    expect(columns.firstElementChild!.contains(title)).toBe(true);
    expect(container.querySelector("[data-model-column]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(MODEL_COLUMN_CLASS.split(" ")));
    expect(container.querySelector("[data-clock]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-24", "shrink-0"]));
    expect(CLOCK_COLUMN_CLASS.split(" ")).toContain("w-24");
  });

  it("draws no model mark on its subagent lines", () => {
    const { container } = render(<MasterRowView {...(FIXTURES[0].props as Parameters<typeof MasterRowView>[0])} />);
    expect(container.querySelectorAll("[data-model]")).toHaveLength(1);
  });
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

  it("on a dense row the clock sits under the actions too, and gives way with the model", () => {
    const props = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
    const { container } = render(<MasterRowView {...props} group="waiting" dense meta={{ ...props.meta, status: "queued" }} />);
    const clock = container.querySelector("[data-clock]")!.className;
    for (const c of ["group-hover:opacity-0", "group-hover:delay-(--delay-hover)", "group-focus-visible:delay-(--dur-instant)", "duration-(--dur-fast)"]) expect(clock).toContain(c);
  });
});

describe("a watching row with agent lines", () => {
  it("drops its detail: the lines say what it watches", async () => {
    const { wireMeta } = await import("../../../test/fakeMetaLink");
    const meta = { ...wireMeta("w1"), environmentId: "local", title: "Overseer", status: "watching", activity: "Waiting on Rail rows" } as never;
    const line = { id: "a1", environmentId: "local", title: "Rail rows", state: "working", detail: "Editing Rail.tsx", agentType: null, threadType: null } as never;
    const draw = (agents: unknown) =>
      render(<MasterRowView meta={meta} digest={{}} agents={agents as never} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu as never} group="working" />);
    const withLines = draw({ lines: [line], more: 0, moreWaiting: 0, done: 0 });
    const status = withLines.container.querySelector("[data-row-status]")!;
    // No word on the board, and no line: the agent's own line says what it waits on.
    expect(status.querySelector("[data-slot=status-word]")).toBeNull();
    expect(status.querySelector("[data-slot=status-detail], [data-row-said]")).toBeNull();
    expect(withLines.container.textContent?.match(/Rail rows/g)).toHaveLength(1);
    withLines.unmount();
    // Alone, the line is whole.
    const alone = draw(null);
    expect(alone.container.querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Waiting on Rail rows");
  });
});
