import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/tcserver/store", () => ({ sessionStore: { metaOf: () => null, isDraft: () => false } }));
vi.mock("../../lib/connection", () => ({ registry: { link: () => null } }));
vi.mock("../../surfaces/threads/master/runPlan/usePlan", () => ({ shownPlan: () => null, rereadPlan: () => undefined }));
vi.mock("../../surfaces/threadChat", async () => ({ SessionActionsContext: (await import("react")).createContext(null) }));

import type { SessionActions } from "../../surfaces/threadChat";
import { noteWrittenDraft } from "../../lib/composerDrafts";
import { GO_LATER_WORDS, GO_MOVED_WORDS, GO_SEND_WORDS, isJustGo, withGo } from "./justGo";

describe("isJustGo", () => {
  it("takes his message that opens with the words just go", () => {
    for (const text of ["just go", "Just go.", "  JUST GO!", "just go, builds on Opus", "just  go"]) expect(isJustGo(text), text).toBe(true);
  });

  it("takes nothing else: the words later on, inside another word, or a no", () => {
    for (const text of ["don't just go", "just going to check", "just good", "go", "please just go", "justgo", "", "Just go ahead and walk me through it", "just go over round 2 first"]) expect(isJustGo(text), text).toBe(false);
  });

  it("takes no quoted line: a Tell draft that begins with just go, and one that quotes it", () => {
    expect(isJustGo("just go\n> Round 2 is ready; the builds can start.\nStart them.")).toBe(false);
    expect(isJustGo("Tell the master\n> just go\nStart the builds.")).toBe(false);
  });
});

describe("withGo", () => {
  const metas: Record<string, { isMaster?: boolean; environmentId: string }> = { m: { isMaster: true, environmentId: "box" }, t: { environmentId: "box" } };
  const rig = (answer: () => Promise<unknown> = () => Promise.resolve()) => {
    const onSubmit = vi.fn(() => undefined);
    const send = vi.fn(answer);
    const giveBack = vi.fn();
    const reread = vi.fn();
    const plan = { rev: 7, waits: true };
    const actions = withGo({ onSubmit } as unknown as SessionActions, { send, metaOf: (id) => metas[id] ?? null, planOf: (id) => (id === "m" ? plan : null), giveBack, reread });
    return { onSubmit, send, giveBack, reread, actions, plan };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("sends a master's just go with the go and the rev of the plan on his screen, and nothing by the plain road", () => {
    const { onSubmit, send, actions } = rig();
    actions.onSubmit("m", "Just go.", []);
    expect(send).toHaveBeenCalledWith("m", "box", "Just go.", [], 7);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("says on Send what it does while the words would carry a go, and nothing otherwise", () => {
    const { actions, plan } = rig();
    expect(actions.sendWords!("m", "just go")).toBe(GO_SEND_WORDS);
    expect(actions.sendWords!("m", "just go ahead and explain")).toBeNull();
    expect(actions.sendWords!("t", "just go")).toBeNull();
    plan.waits = false;
    expect(actions.sendWords!("m", "just go")).toBe(GO_LATER_WORDS);
  });

  it("is busy until the host answers, takes no second go meanwhile, and ends busy", async () => {
    let answer!: () => void;
    const { actions, send } = rig(() => new Promise<void>((resolve) => (answer = resolve)));
    actions.onSubmit("m", "just go", []);
    expect(actions.sendBusy!.has("m")).toBe(true);
    expect(actions.onSubmit("m", "just go", [])).toBe("a go is still on its way");
    expect(send).toHaveBeenCalledTimes(1);
    answer();
    await settle();
    expect(actions.sendBusy!.has("m")).toBe(false);
  });

  it("on a plan that moved, gives his words back with why and reads the plan again; on a refusal, gives them back with the host's words", async () => {
    const moved = rig(() => Promise.reject(new Error("moved: the plan is at rev 8")));
    moved.actions.onSubmit("m", "just go", []);
    await settle();
    expect(moved.giveBack).toHaveBeenCalledWith("m", "just go", [], GO_MOVED_WORDS);
    expect(moved.reread).toHaveBeenCalledWith("m");
    const refused = rig(() => Promise.reject(new Error("refused: a go goes with a message to a master")));
    refused.actions.onSubmit("m", "just go", []);
    await settle();
    expect(refused.giveBack.mock.calls[0]![3]).toMatch(/^Not sent: /);
    expect(refused.reread).not.toHaveBeenCalled();
  });

  it("never sends a go for his Send of a draft a tool wrote, even one that opens with just go; the next typed one may", () => {
    const { onSubmit, send, actions } = rig();
    noteWrittenDraft("m");
    actions.onSubmit("m", "just go", []);
    expect(send).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    actions.onSubmit("m", "just go", []);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps every other message on its own road: another thread, other words, Also send to, a new pass, a pause, a compaction", () => {
    const { onSubmit, send, actions } = rig();
    actions.onSubmit("t", "just go", []);
    actions.onSubmit("m", "go on then", []);
    actions.onSubmit("m", "just go", [], { alsoTo: ["m2"] });
    actions.onSubmit("m", "just go", [], { newPass: true });
    actions.onSubmit("m", "just go", [], { intent: "pause" });
    actions.onSubmit("m", "just go", [], { intent: "compact" });
    expect(send).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(6);
  });
});
