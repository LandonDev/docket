import { describe, expect, it } from "vitest";
import type { Block } from "../session";
import { attachApprovalBlock, resumeTurnClock, upsertToolBlock } from "./toolBlock";

const user = (over: Partial<Block> = {}): Block => ({ id: "u", role: "user", text: "go", startedAt: 10_000, ...over });
const reply: Block = { id: "a", role: "assistant", text: "ok" };
const stop: Block = { id: "err:3", role: "system", text: "Stopped", stopped: true, ts: 11_000 };
const note: Block = { id: "s:4", role: "system", text: "Context compacted" };

describe("resumeTurnClock", () => {
  it("a turn closed on a stop or a failure restarts at the reopen", () => {
    for (const blocks of [
      [user({ durationMs: 1_000, doneTs: 11_000 }), reply, stop],
      [user({ durationMs: 1_000, doneTs: 11_000 }), reply, stop, note],
      [user({ durationMs: 1_000 }), { ...stop, stopped: undefined, text: "boom" }],
    ]) {
      const [u] = resumeTurnClock(blocks, 20_000);
      expect(u).toMatchObject({ startedAt: 20_000 });
      expect(u.durationMs).toBeUndefined();
      expect(u.doneTs).toBeUndefined();
    }
  });

  it("leaves a completed turn, a running turn and a turn with no user row alone", () => {
    const done = [user({ durationMs: 3_000, doneTs: 13_000 }), reply];
    expect(resumeTurnClock(done, 20_000)).toBe(done);
    const running = [user(), reply];
    expect(resumeTurnClock(running, 20_000)).toBe(running);
    const ranOn = [user({ durationMs: 1_000, doneTs: 11_000 }), stop, reply];
    expect(resumeTurnClock(ranOn, 20_000)).toBe(ranOn);
    const none = [reply];
    expect(resumeTurnClock(none, 20_000)).toBe(none);
  });
});

describe("a skill card from the host", () => {
  const open: Block = { id: "t1", role: "tool", text: "Running tests", tool: { callId: "toolu_other", title: "Running tests", status: "running" } };
  const card = { requestId: "a-1", title: "Change the skill alpha", name: "skill_write", input: { where: "Every workspace" } };

  it("a bridge card (an id no row has) stands on its own while another call is open, and its call's row never takes it", () => {
    const withCard = attachApprovalBlock([user(), open], "/w", { ...card, callId: "skill-card:abcd1234" }, "c1");
    expect(withCard).toHaveLength(3);
    expect(withCard[1]).toBe(open);
    expect(withCard[2]).toMatchObject({ id: "c1", approval: { requestId: "a-1" }, tool: { callId: "skill-card:abcd1234", name: "skill_write" } });
    // The bridge's call row lands after the card, under its own id.
    const withCall = upsertToolBlock(withCard, "/w", { callId: "item_9", title: "app skill_write", status: "running" }, "c2");
    expect(withCall).toHaveLength(4);
    expect(withCall[2]).toBe(withCard[2]);
    expect(withCall[3].approval).toBeUndefined();
  });

});
