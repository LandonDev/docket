import { expect, it } from "vitest";
import type { ActivityRow } from "./activity/activity";
import { CLEARED_WORD, needMark } from "./needMark";
import { facts, quietNeed } from "./overview/facts";
import type { Item } from "./overview/model";

it("draws a cleared waiting thread in the muted mark and the plain word, and leaves every other state alone", () => {
  expect(needMark("waiting", true)).toEqual({ state: "queued", word: CLEARED_WORD });
  expect(needMark("waiting", false)).toEqual({ state: "waiting" });
  expect(needMark("waiting", undefined)).toEqual({ state: "waiting" });
  // A failed or stopped thread keeps its true word after a clear.
  expect(needMark("failed", true)).toEqual({ state: "failed" });
  expect(needMark("stopped", true)).toEqual({ state: "stopped" });
});

const item = (row: Partial<ActivityRow>, state: Item["state"]) =>
  ({ row: { title: "t", status: "waiting", ...row }, state }) as Item;

it("calls a row quiet only when nothing on it, below it or in its master's brief still asks", () => {
  expect(quietNeed(item({ needCleared: true }, "Waiting"))).toBe(true);
  expect(quietNeed(item({ needCleared: true, needsYou: true }, "Needs you"))).toBe(false);
  expect(quietNeed(item({}, "Needs you"))).toBe(false);
});

it("words a cleared row once as Waiting, and as the need again when a master's brief names one", () => {
  const cleared = item({ needCleared: true }, "Waiting");
  expect(facts(cleared).shown).toEqual({ state: "queued", word: CLEARED_WORD });
  expect(facts(cleared, "Pick a look").shown).toEqual({ state: "waiting" });
  expect(facts(item({}, "Needs you")).shown).toEqual({ state: "waiting" });
});
