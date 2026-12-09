import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "./tcserver/types";

const calls: { id: string; params: Record<string, unknown> }[] = [];
const h = vi.hoisted(() => ({ fail: false, lost: false, kind: "sent" as "sent" | "steered" | "queued" }));
vi.mock("./tcserver/commands", () => ({
  forwardFilesLeft: async (id: string, from: unknown) => {
    calls.push({ id, params: { files: from } });
    return ["r.log"];
  },
  forwardTo: async (id: string, params: Record<string, unknown>) => {
    if (h.fail) throw new Error("not connected");
    calls.push({ id, params });
    // The request went out; the socket closed before its answer came.
    if (h.lost) throw new (await import("./connection/transport")).ConnectionLostError("connection closed");
    return { kind: h.kind };
  },
}));

import { registry } from "./connection";
import { sessionStore } from "./tcserver/store";
import { workspaceStore } from "./tcserver/workspaces";
import { filesLeft, filesLeftFor, FORWARD_NEEDS_UPDATE, forwardMessage, forwardOrder, forwardRows, forwardTold, forwardedWords, reportTarget, saveReportTarget } from "./forward";
import { onSendToThread } from "./sendToThreadPort";

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: id, status: "idle", environmentId: "local", parentId: null, projectId: null, workspaceId: null, archived: false, updatedAt: 1, isMaster: false, ...extra }) as SessionMeta;

const METAS = [
  meta("source", { updatedAt: 50 }),
  meta("old master", { isMaster: true, updatedAt: 2 }),
  meta("new master", { isMaster: true, updatedAt: 9, environmentId: "env_box" }),
  meta("recent chat", { updatedAt: 8 }),
  meta("older chat", { updatedAt: 3 }),
  meta("archived", { archived: true, updatedAt: 99 }),
  meta("subagent", { parentId: "source", updatedAt: 99 }),
];
const byId = (id: string): SessionMeta | null => METAS.find((m) => m.id === id) ?? null;

beforeEach(() => {
  calls.length = 0;
  h.fail = false;
  h.lost = false;
  h.kind = "sent";
  vi.spyOn(sessionStore, "metaOf").mockImplementation(byId);
  vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["forward"] } } as never);
  // This window's name for a computer against the id the computer answers as.
  vi.spyOn(sessionStore, "hostIdOf").mockImplementation((id) => (id === "local" ? "env_mac" : id));
});
afterEach(() => vi.restoreAllMocks());

describe("the picker's rows", () => {
  it("masters first, newest first, then the other threads, newest first; never the message's own thread, an archived one or a subagent", () => {
    const order = forwardOrder(METAS, "source");
    expect(order).toEqual(["new master", "old master", "recent chat", "older chat"]);
    const rows = forwardRows(order, "source", "");
    expect(rows.masters.map((m) => m.id)).toEqual(["new master", "old master"]);
    expect(rows.threads.map((m) => m.id)).toEqual(["recent chat", "older chat"]);
  });

  it("his words narrow both kinds, every word anywhere in the title", () => {
    const order = forwardOrder(METAS, "source");
    expect(forwardRows(order, "source", "master OLD").masters.map((m) => m.id)).toEqual(["old master"]);
    expect(forwardRows(order, "source", "chat").threads.map((m) => m.id)).toEqual(["recent chat", "older chat"]);
    expect(forwardRows(order, "source", "nothing")).toEqual({ masters: [], threads: [] });
  });

  it("the master for reports is picked among masters alone, whatever the search and even with none pinned", () => {
    const order = forwardOrder(METAS, "");
    expect(forwardRows(order, "", "", true)).toMatchObject({ threads: [] });
    expect(forwardRows(order, "", "", true).masters.map((m) => m.id)).toEqual(["new master", "old master"]);
    expect(forwardRows(order, "", "chat", true)).toEqual({ masters: [], threads: [] });
    const none = METAS.filter((m) => !m.isMaster);
    expect(forwardRows(forwardOrder(none, ""), "", "", true)).toEqual({ masters: [], threads: [] });
  });

  it("a thread archived while the picker is open leaves the list", () => {
    const order = forwardOrder(METAS, "source");
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "old master" ? { ...byId(id)!, archived: true } : byId(id)));
    expect(forwardRows(order, "source", "").masters.map((m) => m.id)).toEqual(["new master"]);
  });
});

describe("forwardMessage", () => {
  it("a message of a thread on the same computer goes by its row alone", async () => {
    const out = await forwardMessage("old master", { sessionId: "source", seq: 12, text: "the reply", wrote: "thread" }, "  Is this right? ");
    expect(out).toMatchObject({ ok: true, kind: "sent" });
    expect(calls).toEqual([{ id: "old master", params: { words: "Is this right?", from: { sessionId: "source", seq: 12 } } }]);
  });

  it("one from another computer goes with its words, its thread's name and whether it is a Work thread", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "source" ? meta("source", { title: "R files", scope: "work" } as Partial<SessionMeta>) : byId(id)));
    await forwardMessage("new master", { sessionId: "source", seq: 12, text: "the reply", wrote: "thread" }, "");
    expect(calls[0]).toEqual({
      id: "new master",
      params: { words: "", from: { sessionId: "source", seq: 12, environmentId: "env_mac", title: "R files", work: true, text: "the reply", wrote: "thread" } },
    });
  });

  it("a row from another computer carries its forward mark with its words (R3-S4)", async () => {
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "source" ? meta("source", { title: "R files" }) : byId(id)));
    await forwardMessage("new master", { sessionId: "source", seq: 12, text: "<forwarded-message …>", wrote: "person", forward: false }, "");
    expect(calls[0].params.from).toMatchObject({ text: "<forwarded-message …>", wrote: "person", forward: false });
  });

  it("a whole reply, and a row the window cannot name, go with their words; a report says so", async () => {
    await forwardMessage("old master", { sessionId: "source", seq: 12, text: "all of it", wrote: "thread", whole: true }, "", true);
    await forwardMessage("old master", { sessionId: "source", text: "just sent", wrote: "person" }, "");
    expect(calls.map((c) => c.params)).toEqual([
      { words: "", from: { sessionId: "source", seq: 12, text: "all of it", wrote: "thread" }, report: true },
      { words: "", from: { sessionId: "source", text: "just sent", wrote: "person" } },
    ]);
  });

  it("says why it did not go: a computer that does not take one yet, one that does not answer, a thread gone", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["ask"] } } as never);
    expect(await forwardMessage("old master", { sessionId: "source", seq: 1, text: "x", wrote: "thread" }, "")).toEqual({ ok: false, words: FORWARD_NEEDS_UPDATE });
    vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["forward"] } } as never);
    h.fail = true;
    expect(await forwardMessage("old master", { sessionId: "source", seq: 1, text: "x", wrote: "thread" }, "")).toEqual({ ok: false, words: "Couldn't send. Its computer isn't answering." });
    expect(await forwardMessage("archived", { sessionId: "source", seq: 1, text: "x", wrote: "thread" }, "")).toEqual({ ok: false, words: "Couldn't send. That thread is gone." });
    expect(calls).toEqual([]);
  });

  it("the toast's words: sent, reported, or where the host queued it (a paused thread, a busy one) (R1-S10)", () => {
    const target = byId("old master")!;
    expect(forwardedWords({ ok: true, target, kind: "sent" }, false)).toBe("Sent to old master");
    expect(forwardedWords({ ok: true, target, kind: "steered" }, true)).toBe("Reported to old master");
    expect(forwardedWords({ ok: true, target: { ...target, status: "paused" }, kind: "queued" }, true)).toBe("old master: Queued until it continues");
    expect(forwardedWords({ ok: true, target: { ...target, status: "running" }, kind: "queued" }, false)).toBe("old master: Queued for its next turn");
  });

  it("a send that did not go opens the picker again on the same thread with his line (R1-S10)", async () => {
    vi.doMock("../components/ui/toaster", () => ({ loadToast: async () => Object.assign(() => {}, { error: () => {} }) }));
    const opened: unknown[] = [];
    const off = onSendToThread((ask) => void opened.push(ask));
    h.fail = true;
    const source = { sessionId: "source", seq: 3, text: "x", wrote: "thread" as const };
    await forwardTold("old master", source, "Why did this fail?");
    off();
    expect(opened).toEqual([{ kind: "send", source, again: { targetId: "old master", words: "Why did this fail?" } }]);
  });

  it("a send whose answer was lost after it went out says it may have arrived and opens nothing, so his second press cannot put it in twice (F R8-S1)", async () => {
    const said: string[] = [];
    const errors: string[] = [];
    vi.doMock("../components/ui/toaster", () => ({ loadToast: async () => Object.assign((w: string) => void said.push(w), { error: (w: string) => void errors.push(w) }) }));
    const opened: unknown[] = [];
    const off = onSendToThread((ask) => void opened.push(ask));
    h.lost = true;
    const result = await forwardTold("old master", { sessionId: "source", seq: 3, text: "x", wrote: "thread" as const }, "Why did this fail?");
    off();
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: false, unconfirmed: true });
    expect(said).toEqual(["old master may have it: its computer stopped answering. Look there before you send it again."]);
    expect(errors).toEqual([]);
    expect(opened).toEqual([]);
  });

  it("asks the receiving host's own verdict where it can: a host that says forwardFiles answers which stay (R2-S9)", async () => {
    vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { features: ["forward", "forwardFiles"] } } as never);
    const source = { sessionId: "source", seq: 3, text: "x", wrote: "person" as const, files: ["r.log"] };
    expect(await filesLeftFor(source, byId("old master")!)).toEqual(["r.log"]);
    expect(calls).toEqual([{ id: "old master", params: { files: { sessionId: "source", seq: 3 } } }]);
    // Another computer's thread is never asked: its files cannot ride.
    expect(await filesLeftFor(source, byId("new master")!)).toEqual(["r.log"]);
    expect(calls).toHaveLength(1);
  });

  it("names the files that stay behind: none to a code thread on the same computer, all across computers or into Work (R1-S11)", () => {
    const source = { sessionId: "source", seq: 3, text: "What does this log show?", wrote: "person" as const, files: ["build.log"] };
    expect(filesLeft(source, byId("old master")!)).toEqual([]);
    expect(filesLeft(source, byId("new master")!)).toEqual(["build.log"]);
    expect(filesLeft(source, { ...byId("old master")!, scope: "work" } as SessionMeta)).toEqual(["build.log"]);
    expect(filesLeft({ ...source, seq: undefined }, byId("old master")!)).toEqual(["build.log"]);
    expect(filesLeft({ ...source, files: undefined }, byId("new master")!)).toEqual([]);
  });
});

describe("the master that takes reports", () => {
  const defaults = { provider: "claude", model: "", reasoning: "medium", permission: "edits" } as const;

  it("is the one set's pick while the window knows the thread and it is a master, not archived", () => {
    const at = vi.spyOn(workspaceStore, "defaultsAt");
    at.mockReturnValue({ defaults: { ...defaults, reportTo: { environmentId: "env_box", sessionId: "new master" } }, overridden: true });
    expect(reportTarget()?.id).toBe("new master");
    at.mockReturnValue({ defaults: { ...defaults, reportTo: { environmentId: "local", sessionId: "archived" } }, overridden: true });
    expect(reportTarget()).toBeNull();
    // Unpinned since: no longer a master, so the next report asks.
    at.mockReturnValue({ defaults: { ...defaults, reportTo: { environmentId: "local", sessionId: "recent chat" } }, overridden: true });
    expect(reportTarget()).toBeNull();
    at.mockReturnValue({ defaults: { ...defaults, reportTo: { environmentId: "local", sessionId: "deleted" } }, overridden: true });
    expect(reportTarget()).toBeNull();
    at.mockReturnValue({ defaults, overridden: false });
    expect(reportTarget()).toBeNull();
  });

  it("a pick is laid on the set as it stands, so no other field is lost", async () => {
    vi.spyOn(workspaceStore, "defaultsAt").mockReturnValue({ defaults: { ...defaults, permission: "auto", startOn: "mac" }, overridden: true });
    const save = vi.spyOn(workspaceStore, "saveDefaults").mockResolvedValue();
    await saveReportTarget(byId("new master")!);
    expect(save).toHaveBeenCalledWith(registry.primaryEnvironmentId, null, { ...defaults, permission: "auto", startOn: "mac", reportTo: { environmentId: "env_box", sessionId: "new master" } });
    // A master on this computer is kept by the id every other computer knows it by.
    await saveReportTarget(byId("old master")!);
    expect(save).toHaveBeenLastCalledWith(registry.primaryEnvironmentId, null, expect.objectContaining({ reportTo: { environmentId: "env_mac", sessionId: "old master" } }));
  });
});
