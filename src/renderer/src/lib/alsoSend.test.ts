import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "./tcserver/types";

const calls: string[] = [];
const h = vi.hoisted(() => ({ fail: new Set<string>(), queued: new Set<string>() }));
vi.mock("./promptPreparation", () => ({ preparePrompt: async (_env: string, text: string) => text }));
vi.mock("./tcserver/commands", () => ({
  queueAdd: async (id: string, text: string, files: unknown[], settings: object, steer: boolean, ask?: boolean) => {
    if (h.fail.has(id)) throw new Error("not connected");
    calls.push(`add ${id} ${JSON.stringify(text)} files=${files.length} settings=${Object.keys(settings).length} steer=${steer} ask=${!!ask}`);
    return h.queued.has(id) ? { kind: "queued", item: { id: `q-${id}`, text, ts: 1 } } : { kind: "steered", id: `m-${id}` };
  },
  queueSteer: async (id: string, item: string) => void calls.push(`steer ${id} ${item}`),
  sendTo: async (id: string, text: string, ask?: boolean) => {
    if (h.fail.has(id)) throw new Error("not connected");
    calls.push(`send ${id} ${JSON.stringify(text)} ask=${!!ask}`);
  },
}));

import { registry } from "./connection";
import { sessionStore } from "./tcserver/store";
import { alsoSend, alsoSentWords, otherMasters } from "./alsoSend";

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: id, status: "idle", environmentId: "local", parentId: null, projectId: null, workspaceId: null, archived: false, updatedAt: 1, isMaster: true, ...extra }) as SessionMeta;

beforeEach(() => {
  calls.length = 0;
  h.fail.clear();
  h.queued.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("otherMasters", () => {
  it("lists every pinned master but this one, on any host and in any project, by name", () => {
    const metas = [
      meta("self", { updatedAt: 9 }),
      meta("old", { updatedAt: 2 }),
      meta("box", { updatedAt: 5, environmentId: "env_box", projectId: "p2" }),
      meta("plain", { isMaster: false }),
      meta("gone", { archived: true }),
      meta("sub", { parentId: "self" }),
    ];
    expect(otherMasters(metas, "self").map((m) => m.id)).toEqual(["box", "old"]);
    // A push that moves a master's clock moves no row.
    expect(otherMasters(metas.map((m) => (m.id === "old" ? { ...m, updatedAt: 99 } : m)), "self").map((m) => m.id)).toEqual(["box", "old"]);
  });
});

describe("alsoSend", () => {
  it("to a master between turns it is a turn of its own, with no files and the thread's own settings", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: id === "a" ? "idle" : "watching" }));
    const out = await alsoSend(["a", "b"], "Status?");
    expect(calls).toEqual(['send a "Status?" ask=false', 'send b "Status?" ask=false']);
    expect(out.sent.map((m) => m.id)).toEqual(["a", "b"]);
    expect(out.held).toEqual([]);
    expect(out.failed).toEqual([]);
  });

  it("a stopped or failed master takes it as a new turn too, never a copy left in its queue", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: id as SessionMeta["status"] }));
    const out = await alsoSend(["error", "stopped"], "Continue");
    expect(calls).toEqual(['send error "Continue" ask=false', 'send stopped "Continue" ask=false']);
    expect(out.sent).toHaveLength(2);
  });

  it("into an open turn it is a steer of his own; one the host only queued behind an open card is sent on", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: id === "card" ? "waiting" : "running" }));
    h.queued.add("card");
    const out = await alsoSend(["run", "card"], "Finish tonight");
    expect(calls).toEqual([
      'add run "Finish tonight" files=0 settings=0 steer=true ask=false',
      'add card "Finish tonight" files=0 settings=0 steer=true ask=false',
      "steer card q-card",
    ]);
    expect(out.sent.map((m) => m.id)).toEqual(["run", "card"]);
  });

  it("a paused master holds its copy in its queue, and the result says held, not sent", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: "paused" }));
    h.queued.add("p");
    const out = await alsoSend(["p"], "Finish tonight");
    expect(calls).toEqual(['add p "Finish tonight" files=0 settings=0 steer=false ask=false']);
    expect(out.sent).toEqual([]);
    expect(out.held.map((m) => m.id)).toEqual(["p"]);
  });

  it("reads the thread again after the prompt is prepared: one that woke is steered, one archived or unpinned gets no copy", async () => {
    const now = new Map<string, Partial<SessionMeta>>([["woke", { status: "idle" }], ["gone", { status: "idle" }], ["plain", { status: "idle" }]]);
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, now.get(id)));
    const sent = alsoSend(["woke", "gone", "plain"], "Status?");
    // While the prompts are prepared: a report wakes one, he archives another and unpins the third.
    now.set("woke", { status: "running" });
    now.set("gone", { status: "idle", archived: true });
    now.set("plain", { status: "idle", isMaster: false });
    const out = await sent;
    expect(calls).toEqual(['add woke "Status?" files=0 settings=0 steer=true ask=false']);
    expect(out.sent.map((m) => m.id)).toEqual(["woke"]);
    expect(out.failed.map((f) => [f.id, f.words])).toEqual([
      ["gone", "Couldn't send. It is no longer a master."],
      ["plain", "Couldn't send. It is no longer a master."],
    ]);
  });

  it("carries the question mark to each copy", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: id === "busy" ? "running" : "idle" }));
    vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["ask"] } } as never);
    await alsoSend(["idle", "busy"], "Which are left?", { ask: true });
    expect(calls).toEqual(['send idle "Which are left?" ask=true', 'add busy "Which are left?" files=0 settings=0 steer=true ask=true']);
  });

  it("one thread failing stops no other, and says why in the steer's words", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "lost" ? null : meta(id, { status: "running" })));
    h.fail.add("down");
    const out = await alsoSend(["down", "ok", "lost"], "Status?");
    expect(out.sent.map((m) => m.id)).toEqual(["ok"]);
    expect(out.failed.map((f) => [f.id, f.words])).toEqual([
      ["down", "Couldn't steer. Its computer isn't answering."],
      ["lost", "Couldn't send. This agent is gone."],
    ]);
  });
});

describe("alsoSend with a question", () => {
  it("gives no copy to a master whose host does not wrap a question, and says why", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { environmentId: id === "old" ? "env_old" : "local" }));
    vi.spyOn(registry, "statusOf").mockImplementation((env) => ({ lastHello: { features: env === "env_old" ? [] : ["ask"] } }) as never);
    const out = await alsoSend(["new", "old"], "Which are left?", { ask: true });
    expect(out.sent.map((m) => m.id)).toEqual(["new"]);
    expect(out.failed.map((f) => [f.id, f.words])).toEqual([["old", "Couldn't ask. Its computer needs an update first."]]);
    expect(calls).toEqual(['send new "Which are left?" ask=true']);
  });
});

describe("alsoSentWords", () => {
  it("names one or two, and counts more", () => {
    expect(alsoSentWords([{ title: "LifeOS Master" }])).toBe("Also sent to LifeOS Master");
    expect(alsoSentWords([{ title: "LifeOS Master" }, { title: "Unification Master" }])).toBe("Also sent to LifeOS Master and Unification Master");
    expect(alsoSentWords([{ title: "A" }, { title: "B" }, { title: "C" }])).toBe("Also sent to 3 masters");
  });
});
