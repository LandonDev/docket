import { describe, expect, it } from "vitest";
import { limitLinesOf } from "@server/shared/limitStrip";
import type { SessionMeta } from "./tcserver/types";
import { limitHeldOf, sameHeld } from "./limitShown";

const limit = (fallback: boolean) =>
  ({
    kind: "rate_limited",
    account: "a@x.com",
    summary: "s",
    cause: "c.",
    limit: { window: { model: "Fable" }, resetsAt: null, room: false, fallback },
    resume: { made: 3, state: "spent" },
  }) as SessionMeta["failure"];

const meta = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => ({ id, provider: "claude", model: "claude-fable-5-2", status: "idle", archived: false, parentId: null, ...over }) as SessionMeta;

describe("limitHeldOf", () => {
  it("reads a held thread's tree pause from its root's own push, the child's copy left as it was (R22-S2)", () => {
    const root = meta("root", { status: "idle", treeHasPaused: false });
    const kid = meta("kid", { parentId: "root", canContinue: true, failure: limit(true), treeHasPaused: false });
    const other = meta("other", { canContinue: true, failure: limit(true) });
    const before = limitHeldOf([root, kid, other]);
    expect(limitLinesOf(before, String)[0].presses.fallback).toEqual(["kid", "other"]);
    // The root alone is pushed paused; the child's cached copy is unchanged.
    const after = limitHeldOf([{ ...root, status: "paused", treeHasPaused: true }, kid, other]);
    const [line] = limitLinesOf(after, String);
    expect(line.ids).toEqual(["kid", "other"]);
    expect(line.presses.fallback).toEqual(["other"]);
    // An unchanged list keeps its items, so the strip does not draw again for nothing.
    expect(sameHeld(after, limitHeldOf([{ ...root, status: "paused", treeHasPaused: true }, kid, other]))).toBe(true);
    // A root not loaded: the child's own copy.
    expect(limitHeldOf([{ ...kid, treeHasPaused: true }]).map((m) => m.treeHasPaused)).toEqual([true]);
  });
});
