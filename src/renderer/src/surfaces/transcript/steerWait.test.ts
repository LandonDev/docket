import { describe, expect, it } from "vitest";
import type { Block } from "../../lib/session";
import { steerWaitOf, steerWaitWords } from "./steerWait";

let n = 0;
const user = (extra: Partial<Block> = {}): Block => ({ id: `u${n++}`, role: "user", text: "go", ...extra });
const call = (name: string, extra: Partial<Block["tool"]> = {}, ts = 1000): Block => ({
  id: `t${n++}`,
  role: "tool",
  text: "",
  ts,
  tool: { name, status: "running", kind: name === "Bash" ? "execute" : "other", ...extra },
});
const done = (name: string): Block => call(name, { status: "completed" });
const steer = (): Block => user({ steerId: "s1", steer: { state: "sent", ts: 5000 } });

describe("steerWaitOf", () => {
  it("is nothing while no call is in flight: the model reads it at its next request", () => {
    expect(steerWaitOf([user(), done("Bash"), steer()])).toBeNull();
  });

  it("names the call in flight by its kind, counted from the call's start", () => {
    expect(steerWaitOf([user(), call("mcp__app__batch_gate", {}, 100), steer()])).toEqual({ on: "call", what: "gate", since: 100 });
    expect(steerWaitOf([user(), call("mcp__app__merge_branch", {}, 200), steer()])).toEqual({ on: "call", what: "merge", since: 200 });
    expect(steerWaitOf([user(), call("Bash", {}, 300), steer()])).toEqual({ on: "call", what: "command", since: 300 });
    expect(steerWaitOf([user(), call("mcp__mac__mac_run", {}, 400), steer()])).toEqual({ on: "call", what: "step", since: 400 });
  });

  it("reads a subagent's call, never the steps inside it", () => {
    const blocks = [user(), call("Agent", { callId: "a" }, 100), call("Bash", { parentCallId: "a" }, 150), steer()];
    expect(steerWaitOf(blocks)).toEqual({ on: "call", what: "subagent", since: 100 });
  });

  it("several calls are these steps, from the oldest", () => {
    expect(steerWaitOf([user(), call("Bash", {}, 100), call("Read", {}, 180), steer()])).toEqual({ on: "call", what: "steps", since: 100 });
  });

  it("a wait on agents holds no steer: it returns on one", () => {
    expect(steerWaitOf([user(), call("mcp__orchestrator__wait_for_agent"), steer()])).toBeNull();
  });

  it("an open card of his wins over everything: nothing is read until he answers", () => {
    const question: Block = { id: "q", role: "tool", text: "", tool: { status: "running", kind: "question" }, question: { questions: [] } as never };
    expect(steerWaitOf([user(), call("Bash"), question, steer()])).toEqual({ on: "card", card: "question" });
    const approval: Block = { id: "a", role: "approval", text: "", tool: { status: "pending" }, approval: { requestId: 1 } };
    expect(steerWaitOf([user(), approval, steer()])).toEqual({ on: "card", card: "approval" });
  });

  it("a compaction in progress is what it waits for, from its start", () => {
    const compaction: Block = { id: "c", role: "system", text: "", compaction: { phase: "start", startedAt: 900 } };
    expect(steerWaitOf([user(), compaction, steer()])).toEqual({ on: "compacting", since: 900 });
  });

  it("never reads past the message that opened the turn", () => {
    expect(steerWaitOf([call("Bash"), user(), steer()])).toBeNull();
  });
});

describe("steerWaitWords", () => {
  it("says what the steer is behind, and never when it will be read", () => {
    expect(steerWaitWords({ on: "call", what: "gate" })).toBe("Reads this after the gate");
    expect(steerWaitWords({ on: "call", what: "merge" })).toBe("Reads this after the merge");
    expect(steerWaitWords({ on: "call", what: "command" })).toBe("Reads this after this command");
    expect(steerWaitWords({ on: "call", what: "subagent" })).toBe("Reads this after its subagent");
    expect(steerWaitWords({ on: "call", what: "step" })).toBe("Reads this after this step");
    expect(steerWaitWords({ on: "call", what: "steps" })).toBe("Reads this after these steps");
    expect(steerWaitWords({ on: "compacting" })).toBe("Reads this after compacting");
    expect(steerWaitWords({ on: "card", card: "question" })).toBe("Answer the question above first");
    expect(steerWaitWords({ on: "card", card: "approval" })).toBe("Allow or deny the step above first");
  });
});
