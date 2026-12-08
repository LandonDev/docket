import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "./tcserver/types";

const calls: string[] = [];
const h = vi.hoisted(() => ({ fail: new Set<string>(), queued: new Set<string>(), gone: new Set<string>() }));
vi.mock("./promptPreparation", () => ({ preparePrompt: async (_env: string, text: string) => text }));
vi.mock("./tcserver/commands", () => ({
  queueAdd: async (id: string, text: string, files: unknown[], settings: object, steer: boolean) => {
    if (h.fail.has(id)) throw new Error("not connected");
    calls.push(`add ${id} ${JSON.stringify(text)} files=${files.length} settings=${Object.keys(settings).length} steer=${steer}`);
    return h.queued.has(id) ? { kind: "queued", item: { id: `q-${id}`, text, ts: 1 } } : { kind: "steered", id: `m-${id}` };
  },
  queueSteer: async (id: string, item: string) => void calls.push(`steer ${id} ${item}`),
  alsoSendTo: async (id: string, text: string) => {
    if (h.fail.has(id)) throw new Error("not connected");
    if (h.gone.has(id)) throw new Error("no longer a master");
    calls.push(`also ${id} ${JSON.stringify(text)}`);
    return { kind: h.queued.has(id) ? "queued" : "sent" };
  },
  sendTo: async (id: string, text: string) => {
    if (h.fail.has(id)) throw new Error("not connected");
    calls.push(`send ${id} ${JSON.stringify(text)}`);
  },
}));

import { registry } from "./connection";
import { sessionStore } from "./tcserver/store";
import { alsoSend, alsoSentWords, NO_LONGER_A_MASTER, otherMasters } from "./alsoSend";

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: id, status: "idle", environmentId: "local", parentId: null, projectId: null, workspaceId: null, archived: false, updatedAt: 1, isMaster: true, ...extra }) as SessionMeta;

beforeEach(() => {
  calls.length = 0;
  h.fail.clear();
  h.queued.clear();
  h.gone.clear();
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
  beforeEach(() => void vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["alsoSend"] } } as never));

  it("each copy goes by the host's own check, with no files, whatever the thread is doing (R2-S3)", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: id === "a" ? "idle" : "running" }));
    const out = await alsoSend(["a", "b"], "Status?");
    expect(calls).toEqual(['also a "Status?"', 'also b "Status?"']);
    expect(out.sent.map((m) => m.id)).toEqual(["a", "b"]);
    expect(out.held).toEqual([]);
    expect(out.failed).toEqual([]);
  });

  it("a host that cannot check its destination gets no copy and no other request: it says to update (R2-S3)", async () => {
    vi.spyOn(registry, "statusOf").mockImplementation((env) => ({ lastHello: { features: env === "env_old" ? ["forward"] : ["alsoSend"] } }) as never);
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: "idle", ...(id === "old" ? { environmentId: "env_old" } : {}) }));
    const out = await alsoSend(["old", "new"], "Status?");
    expect(calls).toEqual(['also new "Status?"']);
    expect(out.failed.map((f) => [f.id, f.words])).toEqual([["old", "Couldn't send. Its computer needs an update first."]]);
  });

  it("reads the thread again after the prompt is prepared: one archived or unpinned since gets no copy", async () => {
    const now = new Map<string, Partial<SessionMeta>>([["woke", { status: "idle" }], ["gone", { status: "idle" }], ["plain", { status: "idle" }]]);
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, now.get(id)));
    const sent = alsoSend(["woke", "gone", "plain"], "Status?");
    // While the prompts are prepared: a report wakes one, he archives another and unpins the third.
    now.set("woke", { status: "running" });
    now.set("gone", { status: "idle", archived: true });
    now.set("plain", { status: "idle", isMaster: false });
    const out = await sent;
    expect(calls).toEqual(['also woke "Status?"']);
    expect(out.sent.map((m) => m.id)).toEqual(["woke"]);
    expect(out.failed.map((f) => [f.id, f.words])).toEqual([
      ["gone", "Couldn't send. It is no longer a master."],
      ["plain", "Couldn't send. It is no longer a master."],
    ]);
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

describe("alsoSentWords", () => {
  it("names one or two, and counts more", () => {
    expect(alsoSentWords([{ title: "LifeOS Master" }])).toBe("Also sent to LifeOS Master");
    expect(alsoSentWords([{ title: "LifeOS Master" }, { title: "Unification Master" }])).toBe("Also sent to LifeOS Master and Unification Master");
    expect(alsoSentWords([{ title: "A" }, { title: "B" }, { title: "C" }])).toBe("Also sent to 3 masters");
  });
});

describe("alsoSend on a host that judges the copy (R1-S6, R1-S10)", () => {
  it("each copy is the host's to take: a master it no longer is gets none, one it queued is said to wait", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["alsoSend"] } } as never);
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => meta(id, { status: "running" }));
    h.gone.add("archived elsewhere");
    h.queued.add("compacting");
    const out = await alsoSend(["live", "archived elsewhere", "compacting"], "Land it");
    expect(calls).toEqual(['also live "Land it"', 'also compacting "Land it"']);
    expect(out.sent.map((m) => m.id)).toEqual(["live"]);
    expect(out.held.map((m) => m.id)).toEqual(["compacting"]);
    expect(out.failed).toMatchObject([{ id: "archived elsewhere", words: NO_LONGER_A_MASTER }]);
  });
});
