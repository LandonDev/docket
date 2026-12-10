// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * With a second host of its kind a row names its own in the line it already has (rowBody.ts `boardLine`, `named`):
 * after its words and its count, as one text, never a chip or a line of its own. With one host of a kind, nothing.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
const NOW = new Date(2026, 11, 7, 7, 12).getTime();
const MIN = 60_000;
type Over = Partial<Parameters<typeof MasterRowView>[0]>;
type Busy = NonNullable<typeof base.meta.busyWith>;
const row = (over: Over = {}) => render(<MasterRowView {...base} agents={null} now={NOW} {...over} />).container;
const NB = " ";
const counting = { line: "Running the sign-in tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } as Busy;
const chat = { ...base.meta, threadType: "chat" as const, statusDetail: undefined, busyWith: counting };

afterEach(cleanup);

describe("a row on one of two hosts of a kind", () => {
  it("says its host after the line and the count, in the same text", () => {
    const c = row({ meta: chat, digest: { since: 0 }, named: "Mac mini" });
    const said = c.querySelector("[data-row-said]")!;
    expect(said.textContent).toBe(`Running the sign-in tests, 14${NB}of${NB}40, on Mac mini`);
    expect(said.children).toHaveLength(0);
  });

  it("says nothing of its host without a second host of its kind", () => {
    const c = row({ meta: chat, digest: { since: 0 } });
    expect(c.querySelector("[data-row-said]")!.textContent).toBe(`Running the sign-in tests, 14${NB}of${NB}40`);
    expect(c.textContent).not.toContain("Mac mini");
  });

  it("a slot wait names the host in its own words", () => {
    const c = row({ group: "waiting", dense: true, meta: { ...base.meta, status: "queued" }, digest: { since: 0 }, named: "Mac mini" });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Waiting for a free slot on Mac mini");
  });

  it("a question keeps its words alone", () => {
    const c = row({ group: "needs", meta: { ...base.meta, status: "waiting", activity: "Bash", busyWith: undefined }, digest: { since: 0 }, named: "Mac mini" });
    expect(c.querySelector("[data-row-status]")!.textContent).toContain("Approve Bash");
    expect(c.textContent).not.toContain("Mac mini");
  });
});
