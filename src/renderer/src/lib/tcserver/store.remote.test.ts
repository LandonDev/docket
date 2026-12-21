import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLD_SLICE_MS, GAP_BLOCK, JUMP_PAGES, KEEP_RECENT, olderRunDone, sessionStore, type Link } from "./store";
import { transcriptTailCache } from "./tailCache";
import { HISTORY_PAGE_ROWS } from "@server/shared/wireBudgets";
import { emptyFold, FoldBuilder, foldPage, foldProbe } from "./fold";
import { perfThread } from "../../../../../scripts/lib/ios-perf-seeds";
import { openStamps } from "../openStamps";
import { ConnectionLostError } from "../connection";
import { newSession } from "../session";
import type { EventRow, ServerPush, SessionMeta } from "./types";
import type { EventsPage, OmittedBody, SessionPage, SessionChanges } from "@server/shared/wire";
import { workingPhase } from "../../surfaces/transcript/workingPhase";
import { afterOpen, markUsable, resetOpenPhase } from "./openPhase";
import { blockForSeq, pageTowardJump, pendingTranscriptJump, requestTranscriptJump, takeTranscriptJump } from "../transcriptJump";

/**
 * The store over a remote socket: pages of the list, bounded pages of the
 * log with history on demand, a resume that resets, coalesced pushes, and
 * bodies that stayed on the server until a row opens.
 */

function meta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local",
    id: "s1",
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: null,
    planPath: null,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoning: "medium",
    agentType: "implementer",
    title: "claude · implementer",
    cwd: "/repo",
    status: "idle",
    archived: false,
    pinned: false,
    permission: "edits",
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

function wireMeta(over: Partial<SessionMeta> = {}): Omit<SessionMeta, "environmentId"> {
  const { environmentId: _environmentId, ...wire } = meta(over);
  return wire;
}

const row = (sessionId: string, seq: number, event: EventRow["event"]): EventRow => ({
  sessionId,
  seq,
  ts: 1_000 + seq,
  event,
});

const omitted = (text: string): OmittedBody => ({
  omitted: true,
  bytes: text.length,
  lines: text.split("\n").length,
  head: text.split("\n")[0],
});

class RemoteLink implements Link {
  environmentId = "local";
  connected = true;
  readonly profile = "remote" as const;
  calls: { method: string; params: unknown }[] = [];
  /** session.list answers these pages in order, with a cursor between. */
  pages: Omit<SessionMeta, "environmentId">[][] = [];
  /** The log per session, as the remote socket would project it. */
  events = new Map<string, EventRow[]>();
  /** Rows whole, by `sessionId:seq`, for session.rowBody. */
  full = new Map<string, EventRow>();
  /** When set, a resume (afterSeq alone) answers this page. */
  resume: EventsPage | null = null;
  changes: SessionChanges | null = null;
  /** Rows per tail or older page. */
  pageRows = 4;
  /** While set, every session.events answer waits here until released. */
  holdEvents: (() => void)[] | null = null;
  /** The next session.events alone waits here until released (an answer lost on a live link). */
  holdNext: (() => void)[] | null = null;
  /** While set, every session.list and session.changes answer waits here until released. */
  holdList: (() => void)[] | null = null;
  /** The host's subscriptions on this socket: one a thread, whatever asked for it. */
  subscribed = new Set<string>();
  /** The resume this socket's URL named (Transport.given): its page waits for `pushResume`, given once. */
  resumeAsk: { sessionId: string; afterSeq: number } | null = null;
  private resumed: EventsPage | null = null;
  private resumeWaiters: ((page: EventsPage) => void)[] = [];
  given(sessionId: string, afterSeq: number): Promise<EventsPage | null> | null {
    const ask = this.resumeAsk;
    if (!ask || ask.sessionId !== sessionId || ask.afterSeq !== afterSeq) return null;
    this.resumeAsk = null;
    return this.resumed ? Promise.resolve(this.resumed) : new Promise((resolve) => this.resumeWaiters.push(resolve));
  }
  /** The host serves the URL's resume: the page from the cursor, the socket subscribed, the push sent. */
  pushResume(sessionId: string, afterSeq: number): void {
    const range = (this.events.get(sessionId) ?? []).filter((r) => r.seq > afterSeq);
    const page: EventsPage = { rows: range, moreBefore: false, moreAfter: false, reset: false, subscribed: true };
    this.subscribed.add(sessionId);
    this.resumed = page;
    for (const w of this.resumeWaiters.splice(0)) w(page);
    this.push({ push: "resume", sessionId, page });
  }
  private pushListeners = new Set<(push: ServerPush) => void>();
  private openListeners = new Set<() => void>();

  request<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params });
    const p = params as { sessionId?: string; subscribe?: boolean } | undefined;
    if (method === "session.subscribe" || (method === "session.events" && p?.subscribe)) this.subscribed.add(p!.sessionId!);
    if (method === "session.unsubscribe") this.subscribed.delete(p!.sessionId!);
    const next = this.holdNext;
    if (method === "session.events" && next) {
      this.holdNext = null;
      const answer = this.answer<T>(method, params);
      return new Promise<T>((resolve) => next.push(() => resolve(answer)));
    }
    const lists = this.holdList;
    if ((method === "session.list" || method === "session.changes") && lists) {
      const answer = this.answer<T>(method, params);
      return new Promise<T>((resolve) => lists.push(() => resolve(answer)));
    }
    const hold = this.holdEvents;
    if (method === "session.events" && hold) {
      const answer = this.answer<T>(method, params);
      return new Promise<T>((resolve) => hold.push(() => resolve(answer)));
    }
    return this.answer<T>(method, params);
  }
  private answer<T>(method: string, params?: unknown): Promise<T> {
    if (method === "session.changes") return Promise.resolve(this.changes as T);
    if (method === "session.list") {
      const p = (params ?? {}) as { cursor?: string; archived?: boolean };
      if (p.archived) return Promise.resolve({ sessions: [], cursor: null } as T);
      const idx = p.cursor ? Number(p.cursor) : 0;
      const page: SessionPage = {
        sessions: this.pages[idx] ?? [],
        cursor: idx + 1 < this.pages.length ? String(idx + 1) : null,
      };
      return Promise.resolve(page as T);
    }
    if (method === "session.events") {
      const { sessionId, afterSeq = 0, beforeSeq, tail, subscribe } = params as {
        sessionId: string;
        afterSeq?: number;
        beforeSeq?: number;
        tail?: number;
        subscribe?: boolean;
      };
      // A current host subscribes inside the request and says so.
      const said = subscribe ? { subscribed: true } : {};
      const all = this.events.get(sessionId) ?? [];
      if (tail) {
        const range = all.filter((r) => r.seq > afterSeq && (beforeSeq === undefined || r.seq < beforeSeq));
        const rows = range.slice(-this.pageRows);
        const page: EventsPage = {
          rows,
          moreBefore: rows.length > 0 && rows[0].seq > afterSeq + 1,
          moreAfter: false,
          reset: false,
          ...said,
        };
        return Promise.resolve(page as T);
      }
      if (this.resume) return Promise.resolve({ ...this.resume, ...said } as T);
      // The host's resume guard (wire.ts eventsPageReads): a cursor past the log, or on a row of another time, starts over from the tail.
      const { afterTs } = params as { afterTs?: number };
      if (afterSeq > 0) {
        const held = all.find((r) => r.seq === afterSeq);
        if (!held || (afterTs !== undefined && held.ts !== afterTs)) {
          const rows = all.slice(-this.pageRows);
          return Promise.resolve({ rows, moreBefore: rows.length > 0 && rows[0].seq > 1, moreAfter: false, reset: true, ...said } as T);
        }
      }
      // A resume without a tail answers the oldest rows after the cursor,
      // capped at a page, and says when more follow (the wire's pager caps
      // the oldest page this way; from a cursor it answers whole or resets).
      const range = all.filter((r) => r.seq > afterSeq && (beforeSeq === undefined || r.seq < beforeSeq));
      const rows = range.slice(0, this.pageRows);
      return Promise.resolve({ rows, moreBefore: false, moreAfter: rows.length < range.length, reset: false, ...said } as T);
    }
    if (method === "session.rowBody") {
      const { sessionId, seq } = params as { sessionId: string; seq: number };
      const whole = this.full.get(`${sessionId}:${seq}`);
      return whole ? Promise.resolve({ row: whole } as T) : Promise.reject(new Error("no row"));
    }
    return Promise.resolve(null as T);
  }
  onPush(l: (push: ServerPush) => void): () => void {
    this.pushListeners.add(l);
    return () => this.pushListeners.delete(l);
  }
  onOpen(l: () => void): () => void {
    this.openListeners.add(l);
    return () => this.openListeners.delete(l);
  }
  onClose() {
    return () => {};
  }
  push(p: ServerPush): void {
    for (const l of this.pushListeners) l(p);
  }
  /** A row appended on the host: in the log, and pushed once to a socket subscribed to its thread. */
  append(r: EventRow): void {
    this.events.set(r.sessionId, [...(this.events.get(r.sessionId) ?? []), r]);
    if (this.subscribed.has(r.sessionId)) this.push({ push: "event", row: r });
  }
  open(): void {
    for (const l of this.openListeners) l();
  }
  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length;
  }
}

/** Six turns of prompt + answer: seqs 1..12. */
function turns(sessionId: string, n = 6, from = 1): EventRow[] {
  const out: EventRow[] = [];
  let seq = from;
  for (let t = 1; t <= n; t++) {
    out.push(row(sessionId, seq++, { type: "user-text", text: `prompt ${t}` }));
    out.push(row(sessionId, seq++, { type: "assistant-text", text: `answer ${t}`, delta: false }));
  }
  return out;
}

let link: RemoteLink;
beforeEach(() => {
  sessionStore.reset();
  link = new RemoteLink();
});
afterEach(() => sessionStore.reset());

/** A link that reports connected lists on connect; `open()` would list again. */
async function boot(l: RemoteLink): Promise<void> {
  sessionStore.attach(l);
  await sessionStore.ready();
}

describe("remote profile: the list", () => {
  it("walks the pages and merges every one", async () => {
    link.pages = [[wireMeta({ id: "a", status: "running" })], [wireMeta({ id: "b" })], [wireMeta({ id: "c" })]];
    await boot(link);
    expect(sessionStore.metas().map((m) => m.id).sort()).toEqual(["a", "b", "c"]);
    const lists = link.calls.filter((c) => c.method === "session.list" && !(c.params as { archived?: boolean })?.archived);
    expect(lists.map((c) => (c.params as { cursor?: string })?.cursor)).toEqual([undefined, "1", "2"]);
  });
});

describe("remote profile: waiting on a first load", () => {
  it("waits through a socket not yet open, where ensureLoaded settles at once", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 1));
    await boot(link);
    link.connected = false;
    await expect(sessionStore.ensureLoaded("s1", "boot")).rejects.toThrow(/not connected/);
    let settled = false;
    const waited = sessionStore.whenLoaded(["s1", "never-heard-of"], 60_000).then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    link.connected = true;
    await sessionStore.ensureLoaded("s1", "boot");
    await waited;
    expect(sessionStore.get("s1")?.loaded).toBe(true);
  });
});

describe("remote profile: pushes", () => {
  it("folds a coalesced events frame and merges a sessions frame", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 1));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")?.blocks).toHaveLength(2);
    link.push({
      push: "events",
      sessionId: "s1",
      rows: [
        row("s1", 3, { type: "user-text", text: "prompt 2" }),
        row("s1", 4, { type: "assistant-text", text: "answer 2", delta: false }),
      ],
    });
    expect(sessionStore.get("s1")?.blocks.map((b) => b.text)).toEqual([
      "prompt 1",
      "answer 1",
      "prompt 2",
      "answer 2",
    ]);
    link.push({ push: "sessions", sessions: [wireMeta({ id: "s1", status: "running" }), wireMeta({ id: "s2" })] });
    expect(sessionStore.metaOf("s1")?.status).toBe("running");
    expect(sessionStore.metaOf("s2")).not.toBeNull();
  });
});

describe("remote profile: history", () => {
  it("paints the tail, pages older rows in on demand, and keeps the tail's block ids", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 12));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const tail = sessionStore.get("s1")!;
    expect(tail.blocks.map((b) => b.text)).toEqual(["prompt 11", "answer 11", "prompt 12", "answer 12"]);
    expect(sessionStore.hasOlderHistory("s1")).toBe(true);
    // No eager head fetch: one session.events so far.
    expect(link.count("session.events")).toBe(1);
    const tailIds = tail.blocks.map((b) => b.id);

    expect(await sessionStore.loadOlder("s1")).toBe(true);
    const after = sessionStore.get("s1")!;
    expect(after.blocks.map((b) => b.text)).toEqual([
      "prompt 9",
      "answer 9",
      "prompt 10",
      "answer 10",
      "prompt 11",
      "answer 11",
      "prompt 12",
      "answer 12",
    ]);
    expect(after.blocks.slice(4).map((b) => b.id)).toEqual(tailIds);
    const older = link.calls.filter((c) => c.method === "session.events").at(-1)!.params as { beforeSeq?: number; tail?: number };
    expect(older.beforeSeq).toBe(21);
    expect(older.tail).toBeGreaterThan(0);

    // Eight loaded, eight more would leave eight on the host: the run goes on to the first row.
    expect(await sessionStore.loadOlder("s1")).toBe(false);
    expect(sessionStore.get("s1")?.blocks).toHaveLength(24);
    expect(sessionStore.hasOlderHistory("s1")).toBe(false);
    expect(sessionStore.isComplete("s1")).toBe(true);
  });

  it("keeps raw rows only while older history is left to refold: a whole log, and a busy thread's pushes, keep none", async () => {
    const kept = (id: string) =>
      (sessionStore as unknown as { entries: Map<string, { rows: EventRow[] | null }> }).entries.get(id)?.rows?.length;
    link.pages = [[wireMeta({ id: "s1" }), wireMeta({ id: "s2" })]];
    link.events.set("s1", turns("s1", 12));
    link.events.set("s2", turns("s2", 2));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.ensureLoaded("s2");
    // s1's tail waits for an older page to refold in front of it; s2's log is whole.
    expect(kept("s1")).toBe(4);
    expect(kept("s2")).toBe(0);
    for (let seq = 5; seq < 205; seq++) link.push({ push: "event", row: row("s2", seq, { type: "user-text", text: `push ${seq}` }) });
    expect(sessionStore.get("s2")?.blocks).toHaveLength(204);
    expect(kept("s2")).toBe(0);
    // Once the climb reaches the first row, s1 lets its rows go too.
    while (await sessionStore.loadOlder("s1"));
    expect(sessionStore.get("s1")?.blocks).toHaveLength(24);
    expect(kept("s1")).toBe(0);
    link.push({ push: "event", row: row("s1", 25, { type: "user-text", text: "prompt 13" }) });
    expect(kept("s1")).toBe(0);
  });

  it("a cold load stamps the open's clock: its ask leaving, its answer, its rows folded, once each and in order", async () => {
    const seen: string[] = [];
    const spies = (["asked", "answered", "folded"] as const).map((k) =>
      vi.spyOn(openStamps, k).mockImplementation((id: string) => void seen.push(`${k} ${id}`)),
    );
    try {
      link.pages = [[wireMeta({ id: "s1" })]];
      link.events.set("s1", turns("s1"));
      await boot(link);
      await sessionStore.ensureLoaded("s1");
      expect(seen).toEqual(["asked s1", "answered s1", "folded s1"]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("ensureComplete pages the whole history in", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    await sessionStore.ensureComplete("s1");
    expect(sessionStore.get("s1")?.blocks).toHaveLength(12);
    expect(link.count("session.events")).toBe(3);
  });

  it("a push that lands while an older page folds is kept", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const loading = sessionStore.loadOlder("s1");
    link.push({ push: "event", row: row("s1", 13, { type: "user-text", text: "prompt 7" }) });
    await loading;
    const texts = sessionStore.get("s1")!.blocks.map((b) => b.text);
    expect(texts[0]).toBe("prompt 1");
    expect(texts.at(-1)).toBe("prompt 7");
  });

  it("a resume whose gap outgrew the budget takes the fresh tail and drops the old fold", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")?.blocks[0].text).toBe("prompt 5");
    link.resume = {
      rows: turns("s1", 2, 41),
      moreBefore: true,
      moreAfter: false,
      reset: true,
    };
    await sessionStore.resync(link);
    const texts = sessionStore.get("s1")!.blocks.map((b) => b.text);
    expect(texts).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
    expect(sessionStore.get("s1")!.blocks[0].id).toBe("u:41");
    expect(sessionStore.hasOlderHistory("s1")).toBe(true);
  });

  it("an optimistic row whose echo is behind a reset tail is claimed when its page lands, never left pending under the stream", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    sessionStore.appendOptimisticUser("s1", "prompt 7");
    const sent = sessionStore.get("s1")!.blocks.at(-1)!;
    expect(sent).toMatchObject({ pending: true, pendingAfter: 12 });
    // The host wrote the echo at 13 and streamed for minutes; the socket
    // shed its pushes, and the resume found the gap past its budget and
    // answered a fresh tail that starts after the echo.
    const stream: EventRow[] = [row("s1", 13, { type: "user-text", text: "prompt 7" })];
    for (let seq = 14; seq <= 24; seq++) stream.push(row("s1", seq, { type: "assistant-text", text: `step ${seq}`, delta: false }));
    link.events.set("s1", [...turns("s1"), ...stream]);
    link.resume = { rows: stream.slice(-4), moreBefore: true, moreAfter: false, reset: true };
    await sessionStore.resync(link);
    let blocks = sessionStore.get("s1")!.blocks;
    expect(blocks[0]).toMatchObject({ pending: true, text: "prompt 7" });
    expect(blocks.at(-1)).toMatchObject({ role: "assistant", text: "step 24" });
    // An older page that stops short of the echo keeps the row pending
    // where it was: first, ahead of the stream, never under it.
    expect(await sessionStore.loadOlder("s1")).toBe(true);
    blocks = sessionStore.get("s1")!.blocks;
    expect(blocks[0]).toMatchObject({ pending: true, text: "prompt 7" });
    expect(blocks.at(-1)).toMatchObject({ role: "assistant", text: "step 24" });
    expect(blocks.filter((b) => b.pending)).toHaveLength(1);
    // The run that holds the echo (on to the first row): the echo takes the row's key, the pending row is gone.
    expect(await sessionStore.loadOlder("s1")).toBe(false);
    blocks = sessionStore.get("s1")!.blocks;
    expect(blocks.some((b) => b.pending)).toBe(false);
    const echo = blocks.find((b) => b.role === "user" && b.text === "prompt 7")!;
    expect(echo).toMatchObject({ id: "u:13", rowKey: sent.id, seq: 13 });
    expect(blocks.map((b) => b.text).slice(-2)).toEqual(["step 23", "step 24"]);
    // The working line over the live turn no longer reads Sending.
    expect(workingPhase(blocks.slice(blocks.indexOf(echo)), null).key).not.toBe("sending");
    // The claim tells the view nothing new is pending, and the echo is folded once.
    expect(sessionStore.get("s1")!.blocks.filter((b) => b.role === "user" && b.text === "prompt 7")).toHaveLength(1);
  });

  it("a pane restored from the saved layout paints the tail once its host lists it, never the oldest page", async () => {
    // The stub enters as a loaded draft with no rows (the setSessions shim),
    // before the box has connected; its first list adopts it and resyncs.
    link.environmentId = "box";
    const stub = { ...newSession("box", "claude", "/repo"), id: "s1", title: "Master" };
    sessionStore.mutate((prev) => [...prev, stub]);
    link.pages = [[wireMeta({ id: "s1", title: "Master" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    const events = link.calls.filter((c) => c.method === "session.events");
    expect(events).toHaveLength(1);
    expect(events[0].params).toMatchObject({ sessionId: "s1", afterSeq: 0, tail: expect.any(Number) });
    const session = sessionStore.get("s1")!;
    expect(session.environmentId).toBe("box");
    expect(session.blocks.map((b) => b.text)).toEqual(["prompt 5", "answer 5", "prompt 6", "answer 6"]);
    expect(sessionStore.hasOlderHistory("s1")).toBe(true);
    expect(await sessionStore.loadOlder("s1")).toBe(false);
    expect(sessionStore.get("s1")!.blocks[0].text).toBe("prompt 1");
  });

  it("a resume page that says more rows follow is followed to the end, not left as the whole fold", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1"));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")?.blocks.at(-1)?.text).toBe("answer 6");
    // Six more turns landed while the socket was down: the pager answers
    // the gap four rows at a time, each page naming the cursor it left.
    link.events.set("s1", turns("s1", 12));
    const before = link.count("session.events");
    await sessionStore.resync(link);
    const pages = link.calls
      .filter((c) => c.method === "session.events")
      .slice(before)
      .map((c) => c.params as { afterSeq: number; tail?: number });
    // Each names the time of the row it holds at its cursor (`row` stamps 1,000 + seq).
    expect(pages).toEqual([
      { sessionId: "s1", afterSeq: 12, afterTs: 1_012 },
      { sessionId: "s1", afterSeq: 16, afterTs: 1_016 },
      { sessionId: "s1", afterSeq: 20, afterTs: 1_020 },
    ]);
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text).slice(-2)).toEqual(["prompt 12", "answer 12"]);
    expect(sessionStore.hasOlderHistory("s1")).toBe(true);
  });
});

describe("remote profile: the catch-up after a reconnect", () => {
  it("holds the second phase behind the shown thread's replay", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    // The first load's hold (until its rows draw) is over; the window has painted.
    resetOpenPhase();
    markUsable();
    link.events.set("s", [...turns("s", 2), ...turns("s", 1, 5)]);
    link.holdEvents = [];
    let second = 0;
    link.onOpen(() => afterOpen(link, () => second++));
    link.open();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const held = link.holdEvents;
    expect(held).toHaveLength(1);
    expect(second).toBe(0);
    link.holdEvents = null;
    for (const release of held) release();
    for (let i = 0; i < 30 && second === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(second).toBe(1);
    resetOpenPhase();
  });

  it("replays each transcript in turn, the shown one at once, and every row of the gap lands once, in order", async () => {
    link.pages = [[wireMeta({ id: "a" }), wireMeta({ id: "b" }), wireMeta({ id: "c" })]];
    for (const id of ["a", "b", "c"]) link.events.set(id, turns(id, 2));
    await boot(link);
    let shown: string | null = "c";
    const shownListeners = new Set<() => void>();
    sessionStore.followShown({ shown: () => shown, onChange: (l) => (shownListeners.add(l), () => shownListeners.delete(l)) });
    sessionStore.setMounted(["a", "b", "c"]);
    for (const id of ["a", "b", "c"]) await sessionStore.ensureLoaded(id);
    // The link drops; while it is down each thread gains a turn.
    for (const id of ["a", "b", "c"]) link.events.set(id, [...turns(id, 2), ...turns(id, 1, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }))]);
    link.holdEvents = [];
    const before = link.count("session.events");
    link.open();
    await new Promise((r) => setTimeout(r, 0));
    const asked = (): string[] =>
      link.calls.filter((c) => c.method === "session.events").slice(before).map((c) => (c.params as { sessionId: string }).sessionId);
    // The shown thread alone: the others wait while its page is out.
    expect(asked()).toEqual(["c"]);
    // A row of the shown thread pushed while its page is out folds once, after it.
    link.push({ push: "event", row: link.events.get("c")!.at(-1)! });
    const held = link.holdEvents;
    // b becomes the shown one while it waits: it goes at once.
    shown = "b";
    for (const l of shownListeners) l();
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["c", "b"]);
    link.holdEvents = null;
    for (const release of held) release();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["c", "b", "a"]);
    for (const id of ["a", "b", "c"]) {
      expect(sessionStore.get(id)!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1"]);
    }
  });

  it("after a new socket the shown thread's replay goes out before session.list answers, once, and its rows fold once", async () => {
    link.pages = [[wireMeta({ id: "a" }), wireMeta({ id: "s" })]];
    for (const id of ["a", "s"]) link.events.set(id, turns(id, 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["a", "s"]);
    for (const id of ["a", "s"]) await sessionStore.ensureLoaded(id);
    // Cut: the shown thread gains a turn on the host.
    link.events.set("s", [...turns("s", 2), ...turns("s", 1, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }))]);
    link.holdList = [];
    const start = link.calls.length;
    link.open();
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    const since = (method: string, id?: string): number =>
      link.calls.slice(start).filter((c) => c.method === method && (!id || (c.params as { sessionId?: string }).sessionId === id)).length;
    // The list is still out, and the shown thread's page is already asked; the other pane waits for the list.
    expect(since("session.list") + since("session.changes")).toBeGreaterThan(0);
    expect(link.holdList).not.toHaveLength(0);
    expect(since("session.events", "s")).toBe(1);
    expect(since("session.events", "a")).toBe(0);
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1"]);
    // The list answers: the other pane replays, the shown one is not asked again, and nothing folds twice.
    const held = link.holdList!;
    link.holdList = null;
    for (const release of held) release();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    expect(since("session.events", "s")).toBe(1);
    expect(since("session.events", "a")).toBe(1);
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1"]);
  });

  it("the dial names the shown thread from its cursor; on the new socket its pushed page folds with no session.events", async () => {
    link.pages = [[wireMeta({ id: "a" }), wireMeta({ id: "s" })]];
    for (const id of ["a", "s"]) link.events.set(id, turns(id, 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    expect(sessionStore.resumeHint("local")).toBeNull();
    await sessionStore.ensureLoaded("s");
    expect(sessionStore.resumeHint("local")).toEqual({ sessionId: "s", afterSeq: 4, afterTs: 1_004 });
    expect(sessionStore.resumeHint("env_other")).toBeNull();
    // Cut: the shown thread gains a turn; the new socket's URL named it from seq 4.
    link.events.set("s", turns("s", 3));
    link.resumeAsk = { sessionId: "s", afterSeq: 4 };
    const start = link.calls.length;
    link.open();
    link.pushResume("s", 4);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const since = (method: string, id: string): number =>
      link.calls.slice(start).filter((c) => c.method === method && (c.params as { sessionId?: string }).sessionId === id).length;
    expect(since("session.events", "s")).toBe(0);
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "prompt 3", "answer 3"]);
    // Live after it: the next row pushed folds once.
    link.append(row("s", 7, { type: "user-text", text: "prompt 4" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text).slice(-2)).toEqual(["answer 3", "prompt 4"]);
  });

  it("a page pushed for a thread no replay holds (shown changed during the dial) is held and replayed from it; an unloaded one is dropped", async () => {
    link.pages = [[wireMeta({ id: "a" }), wireMeta({ id: "s" })]];
    for (const id of ["a", "s"]) link.events.set(id, turns(id, 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("a");
    await sessionStore.ensureLoaded("s");
    link.events.set("a", turns("a", 3));
    // The URL named "a" (shown when the dial left); "s" is shown now and replays as usual.
    link.resumeAsk = { sessionId: "a", afterSeq: 4 };
    const start = link.calls.length;
    link.open();
    link.pushResume("a", 4);
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    const since = (method: string, id: string): number =>
      link.calls.slice(start).filter((c) => c.method === method && (c.params as { sessionId?: string }).sessionId === id).length;
    expect(since("session.events", "a")).toBe(0);
    expect(sessionStore.get("a")!.blocks.map((b) => b.text).slice(-2)).toEqual(["prompt 3", "answer 3"]);
    // A page for a thread this window never loaded: the host is told to drop the subscription it made.
    link.push({ push: "resume", sessionId: "gone", page: { rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true } });
    expect(link.calls.at(-1)).toEqual({ method: "session.unsubscribe", params: { sessionId: "gone" } });
  });

  it("a first load that finishes on a new socket before its list answers is not asked again by the list", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    // A reload: the shown thread is known but not loaded, and its first load beats the open's list.
    link.holdList = [];
    const start = link.calls.length;
    link.open();
    await sessionStore.ensureLoaded("s", "load");
    expect(sessionStore.get("s")!.loaded).toBe(true);
    const held = link.holdList!;
    link.holdList = null;
    for (const release of held) release();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const since = (method: string): number =>
      link.calls.slice(start).filter((c) => c.method === method && (c.params as { sessionId?: string }).sessionId === "s").length;
    expect(since("session.events")).toBe(1);
    expect(since("queue.list")).toBe(1);
    // A host's resync push on that same socket still replays it.
    link.push({ push: "resync" } as ServerPush);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    expect(since("session.events")).toBe(2);
  });

  it("40 kept threads after a cut: one background fetch out at a time, none for a running thread only in the rail", async () => {
    const kept = Array.from({ length: 40 }, (_, i) => `k${i}`);
    const rail = ["r0", "r1", "r2"];
    link.pages = [[...kept.map((id) => wireMeta({ id })), ...rail.map((id) => wireMeta({ id, status: "running" }))]];
    for (const id of [...kept, ...rail]) link.events.set(id, turns(id, 1));
    await boot(link);
    sessionStore.followShown({ shown: () => "k0", onChange: () => () => {} });
    // The rail's running threads were opened once (a hover, an earlier look) and left: loaded, outside the kept set.
    for (const id of rail) await sessionStore.ensureLoaded(id);
    sessionStore.setMounted(kept);
    for (const id of kept) await sessionStore.ensureLoaded(id);
    expect(rail.every((id) => sessionStore.get(id)!.loaded)).toBe(true);
    const gate: (() => void)[] = [];
    link.holdEvents = gate;
    const start = link.calls.length;
    const asked = (): string[] =>
      link.calls.slice(start).filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId);
    link.open();
    let released = 0;
    let most = 0;
    for (let round = 0; round < 400 && released < kept.length; round++) {
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
      most = Math.max(most, asked().length - released);
      const next = gate.shift();
      if (next) {
        next();
        released++;
      }
    }
    expect(asked()[0]).toBe("k0");
    expect(new Set(asked())).toEqual(new Set(kept));
    expect(asked()).toHaveLength(kept.length);
    expect(most).toBe(1);
    expect(asked().some((id) => rail.includes(id))).toBe(false);
    expect(rail.every((id) => !sessionStore.get(id)!.loaded)).toBe(true);
    link.holdEvents = null;
  });

  it("a better route that takes over before the old socket closes leaves the shown thread subscribed on the new one, its rows folded once", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    link.events.set("s", [...turns("s", 2), ...turns("s", 1, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }))]);
    // Socket A (the fallback route): its replay of the shown thread goes out and hangs.
    const real = link.request.bind(link);
    let dropA: ((e: Error) => void) | null = null;
    link.request = (<T,>(method: string, params?: unknown): Promise<T> => {
      if (method === "session.events" && !dropA) {
        link.calls.push({ method, params });
        return new Promise<T>((_, reject) => (dropA = reject));
      }
      return real<T>(method, params);
    }) as typeof link.request;
    link.subscribed.clear();
    link.open();
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect(dropA).not.toBeNull();
    // Socket B (the better route) is announced before A closes: it holds no subscriptions yet.
    link.subscribed.clear();
    const atB = link.calls.length;
    link.open();
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    // A closes: its replay fails.
    dropA!(new ConnectionLostError("connection closed"));
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    const onB = link.calls.slice(atB).filter((c) => c.method === "session.events" && (c.params as { sessionId: string }).sessionId === "s");
    expect(onB).toHaveLength(1);
    expect(link.subscribed.has("s")).toBe(true);
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1"]);
  });

  it("a resume page that comes after pushes of its own thread (a part behind a file piece): every row folds once, in seq order", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    // Cut: rows 5..8 land on the host; the resume page for them waits on the socket behind a file piece.
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    link.events.set("s", [...turns("s", 2), ...late]);
    const gate: (() => void)[] = [];
    link.holdNext = gate;
    link.open();
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect(gate).toHaveLength(1);
    // Rows 7 and 8 again, and a new 9, are pushed ahead of the page.
    const nine = row("s", 9, { type: "user-text", text: "after" });
    link.events.set("s", [...link.events.get("s")!, nine]);
    for (const r of [late[2]!, late[3]!, nine]) link.push({ push: "event", row: r });
    for (const release of gate) release();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2", "late 3", "after"]);
  });


  it("a reconnect read that fails after the host pushed a later row keeps that row held: the cursor stays behind the gap until the retry's page (Sol S7)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    link.events.set("s", [...turns("s", 2), ...late]);
    // The reconnect's read: the host subscribes, pushes row 7, and the page never comes (the socket's answer is lost).
    const real = link.request.bind(link);
    let failed = false;
    link.request = (<T,>(method: string, params?: unknown): Promise<T> => {
      if (method === "session.events" && !failed) {
        failed = true;
        link.calls.push({ method, params });
        link.push({ push: "event", row: late[2]! });
        return Promise.reject(new ConnectionLostError("connection closed"));
      }
      return real<T>(method, params);
    }) as typeof link.request;
    link.open();
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    expect(failed).toBe(true);
    // The list's pass asked again (the early replay failed): rows 5..8 folded once, in order, row 7 not twice.
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2", "late 3"]);
  });

  it("an unload between two slices of a replay's fold stops the fold: reopening starts from the tail, not inside the old page (Sol S12)", async () => {
    const others = ["r0", "r1", "r2", "r3", "r4", "r5"];
    link.pages = [[wireMeta({ id: "s" }), wireMeta({ id: "t" }), ...others.map((id) => wireMeta({ id }))]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.setMounted(["s", "t"]);
    await sessionStore.ensureLoaded("s");
    link.events.set("s", [...turns("s", 2), ...turns("s", 2, 5)]);
    link.pageRows = 8;
    const gate: (() => void)[] = [];
    link.holdEvents = gate;
    link.open();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    expect(gate.length).toBeGreaterThan(0);
    // With its replay out, s leaves the page, six others after it: outside every kept set, still loaded.
    sessionStore.setMounted(["t", ...others]);
    sessionStore.setMounted(["t"]);
    // Every clock read moves 10 ms, so the fold yields after each row; the unload pass runs in the first yield.
    let t = 0;
    let armed = true;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      if (armed) {
        armed = false;
        setTimeout(() => (sessionStore as unknown as { unloadOutsideMounted(): void }).unloadOutsideMounted(), 0);
      }
      return (t += 10);
    });
    link.holdEvents = null;
    for (const release of gate) release();
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    clock.mockRestore();
    expect(sessionStore.get("s")!.loaded).toBe(false);
    const before = link.calls.length;
    await sessionStore.ensureLoaded("s");
    const asked = link.calls.slice(before).find((c) => c.method === "session.events" && (c.params as { sessionId: string }).sessionId === "s")!;
    expect(asked.params).toMatchObject({ afterSeq: 0, tail: expect.any(Number) });
  });

  it("rows held from a socket whose replay failed never fold after a newer socket's page (Sol S18)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    // Socket A: the old host pushes a row 9 it never wrote down, and every read on A fails.
    const real = link.request.bind(link);
    let onA = true;
    link.request = (<T,>(method: string, params?: unknown): Promise<T> => {
      if (method === "session.events" && onA) {
        link.calls.push({ method, params });
        link.push({ push: "event", row: row("s", 9, { type: "user-text", text: "ghost" }) });
        return Promise.reject(new ConnectionLostError("connection closed"));
      }
      return real<T>(method, params);
    }) as typeof link.request;
    link.open();
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    // The host restarts with rows 5..8 kept; socket B's replay folds its page.
    onA = false;
    link.events.set("s", [...turns("s", 2), ...late]);
    link.open();
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2", "late 3"]);
  });

  it("after the host's resync, a transcript whose replay failed keeps its hold until a replay of it works (Sol S7)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    link.events.set("s", [...turns("s", 2), ...late]);
    // The host shed rows 5 and 6, says resync, and pushes row 7; the replay's read fails.
    const real = link.request.bind(link);
    let failing = true;
    link.request = (<T,>(method: string, params?: unknown): Promise<T> => {
      if (method === "session.events" && failing) {
        link.calls.push({ method, params });
        return Promise.reject(new ConnectionLostError("connection closed"));
      }
      return real<T>(method, params);
    }) as typeof link.request;
    link.push({ push: "resync" });
    link.push({ push: "event", row: late[2]! });
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    // Row 7 is not folded past the missing 5 and 6.
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
    // The next resync's replay works: 5..8 fold once, in order.
    failing = false;
    link.push({ push: "resync" });
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2", "late 3"]);
  });

  it("an old socket's resync cleanup never releases a hold the replacement made (Sol S18)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    // Socket B (the second this link opened) holds its replay's lists; its host says resync and pushes row 7.
    const heldLists: (() => void)[] = [];
    const real = link.request.bind(link);
    link.request = (<T,>(method: string, params?: unknown): Promise<T> =>
      method === "session.list" || method === "session.changes"
        ? new Promise<T>((resolve) => heldLists.push(() => void real<T>(method, params).then(resolve)))
        : real<T>(method, params)) as typeof link.request;
    link.open();
    link.push({ push: "resync" });
    link.push({ push: "event", row: late[2]! });
    // Socket A's resync (the first socket) ends now: its cleanup must leave B's hold alone.
    (sessionStore as unknown as { releaseResyncHolds(env: string, socket?: number): void }).releaseResyncHolds("local", 1);
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
  });

  it("a resync whose list fails before any replay starts keeps every hold: the cursor never crosses the gap (Sol S7)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    const real = link.request.bind(link);
    link.request = (<T,>(method: string, params?: unknown): Promise<T> =>
      method === "session.list" || method === "session.changes" ? Promise.reject(new ConnectionLostError("connection closed")) : real<T>(method, params)) as typeof link.request;
    link.push({ push: "resync" });
    link.push({ push: "event", row: late[2]! });
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
  });

  it("a resync while a replay's page is out keeps the rows after it held until a second replay brings the shed ones (Sol S25)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    await sessionStore.ensureLoaded("s");
    // The replay's page (nothing after row 4 yet) waits on the socket.
    const gate: (() => void)[] = [];
    link.holdNext = gate;
    link.open();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    expect(gate).toHaveLength(1);
    // The host appends 5 and 6 but sheds their pushes, says resync, then pushes 7.
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    link.events.set("s", [...turns("s", 2), ...late.slice(0, 3)]);
    link.push({ push: "resync" });
    link.push({ push: "event", row: late[2]! });
    for (const release of gate) release();
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2"]);
  });

  it("a held transcript whose resync failed retries its replay on the load retry's delay, and opening it replays at once (Sol S7)", async () => {
    const setup = async (): Promise<EventRow[]> => {
      sessionStore.reset();
      link = new RemoteLink();
      link.pages = [[wireMeta({ id: "s" })]];
      link.events.set("s", turns("s", 2));
      await boot(link);
      sessionStore.setMounted(["s"]);
      await sessionStore.ensureLoaded("s");
      const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
      link.events.set("s", [...turns("s", 2), ...late]);
      return late;
    };
    const all = ["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2", "late 3"];
    vi.useFakeTimers();
    try {
      for (const way of ["timer", "open"] as const) {
        const late = await setup();
        const real = link.request.bind(link);
        link.request = (<T,>(method: string, params?: unknown): Promise<T> =>
          method === "session.list" || method === "session.changes" ? Promise.reject(new ConnectionLostError("connection closed")) : real<T>(method, params)) as typeof link.request;
        link.push({ push: "resync" });
        link.push({ push: "event", row: late[2]! });
        await vi.advanceTimersByTimeAsync(0);
        expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(all.slice(0, 4));
        const asked = (): number => link.calls.filter((c) => c.method === "session.events").length;
        const before = asked();
        if (way === "timer") await vi.advanceTimersByTimeAsync(1_000);
        else await sessionStore.ensureLoaded("s");
        await vi.advanceTimersByTimeAsync(0);
        expect(asked()).toBe(before + 1);
        expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(all);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("a resync while a first load's page is still out keeps the rows after it held for a second read (Sol S25, S27)", async () => {
    link.pages = [[wireMeta({ id: "s" })]];
    link.events.set("s", turns("s", 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "s", onChange: () => () => {} });
    sessionStore.setMounted(["s"]);
    // The first load's page (rows 1..4) waits on the socket; its request already subscribed.
    const gate: (() => void)[] = [];
    link.holdNext = gate;
    const loaded = sessionStore.ensureLoaded("s");
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    expect(gate).toHaveLength(1);
    // The host appends 5 and 6 but sheds them, says resync, then pushes 7.
    const late = turns("s", 2, 5).map((r, i) => ({ ...r, event: { ...r.event, text: `late ${i}` } as EventRow["event"] }));
    link.events.set("s", [...turns("s", 2), ...late.slice(0, 3)]);
    link.push({ push: "resync" });
    link.push({ push: "event", row: late[2]! });
    for (const release of gate) release();
    await loaded;
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "late 0", "late 1", "late 2"]);
  });

  it("a held replay the host refuses (the thread gone) does not ask again every 15 s; a dropped link does (Sol S28)", async () => {
    vi.useFakeTimers();
    try {
      for (const answer of ["refused", "dropped"] as const) {
        sessionStore.reset();
        link = new RemoteLink();
        link.pages = [[wireMeta({ id: "s" })]];
        link.events.set("s", turns("s", 2));
        await boot(link);
        sessionStore.setMounted(["s"]);
        await sessionStore.ensureLoaded("s");
        const real = link.request.bind(link);
        link.request = (<T,>(method: string, params?: unknown): Promise<T> => {
          if (method === "session.events") {
            link.calls.push({ method, params });
            return Promise.reject(answer === "refused" ? new Error("unknown session: s") : new ConnectionLostError("connection closed"));
          }
          return real<T>(method, params);
        }) as typeof link.request;
        link.push({ push: "resync" });
        await vi.advanceTimersByTimeAsync(0);
        const asked = (): number => link.calls.filter((c) => c.method === "session.events").length;
        const first = asked();
        await vi.advanceTimersByTimeAsync(60_000);
        if (answer === "refused") expect(asked()).toBe(first);
        else expect(asked()).toBeGreaterThan(first);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  /** A master shown in the focused pane whose own page stays out, and a child of its batch. */
  async function masterWithChild(): Promise<{ asked: () => string[] }> {
    link.pages = [[wireMeta({ id: "m" }), wireMeta({ id: "c", parentId: "m" })]];
    for (const id of ["m", "c"]) link.events.set(id, turns(id, 2));
    await boot(link);
    sessionStore.followShown({ shown: () => "m", onChange: () => () => {} });
    link.holdEvents = [];
    void sessionStore.ensureLoaded("m", "pane").catch(() => undefined);
    const asked = (): string[] => link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId);
    return { asked };
  }

  it("a thread a view draws loads at once, never behind the master's fetches", async () => {
    const { asked } = await masterWithChild();
    const off = sessionStore.drawOnScreen("c");
    void sessionStore.ensureLoaded("c", "byId").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m", "c"]);
    off();
  });

  it("a thread asked for before a view draws it starts when it does", async () => {
    const { asked } = await masterWithChild();
    void sessionStore.ensureLoaded("c", "byId").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m"]);
    const off = sessionStore.drawOnScreen("c");
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m", "c"]);
    off();
  });

  it("a thread is on screen until the last view that draws it lets go", async () => {
    const { asked } = await masterWithChild();
    const first = sessionStore.drawOnScreen("c");
    const second = sessionStore.drawOnScreen("c");
    first();
    first();
    void sessionStore.ensureLoaded("c", "byId").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m", "c"]);
    second();
  });

  /** A background fetch out (a hover prefetch, a reconnect's replay) and nothing on screen yet. */
  async function backgroundOut(): Promise<{ asked: () => string[] }> {
    link.pages = [[wireMeta({ id: "bg" }), wireMeta({ id: "b" }), wireMeta({ id: "c" })]];
    for (const id of ["bg", "b", "c"]) link.events.set(id, turns(id, 2));
    await boot(link);
    sessionStore.followShown({ shown: () => null, onChange: () => () => {} });
    link.holdEvents = [];
    void sessionStore.ensureLoaded("bg", "prefetch").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    const asked = (): string[] => link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId);
    expect(asked()).toEqual(["bg"]);
    return { asked };
  }

  it("a pressed thread's fetch starts while a background fetch is out, before any pane mounts", async () => {
    const { asked } = await backgroundOut();
    sessionStore.pressOnScreen("b");
    void sessionStore.ensureLoaded("b", "load").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["bg", "b"]);
  });

  it("an ask for a thread on screen says shown; a background one does not", async () => {
    const { asked } = await backgroundOut();
    sessionStore.pressOnScreen("b");
    void sessionStore.ensureLoaded("b", "load").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["bg", "b"]);
    const shownOf = link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { shown?: boolean }).shown);
    expect(shownOf).toEqual([undefined, true]);
  });

  it("a press ends at the next press: the thread he left waits its turn again", async () => {
    const { asked } = await backgroundOut();
    sessionStore.pressOnScreen("b");
    sessionStore.pressOnScreen("c");
    void sessionStore.ensureLoaded("b", "load").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["bg"]);
  });

  it("a press ends when the focused pane shows the thread", async () => {
    link.pages = [[wireMeta({ id: "bg" }), wireMeta({ id: "b" })]];
    for (const id of ["bg", "b"]) link.events.set(id, turns(id, 2));
    await boot(link);
    let shown: string | null = null;
    const listeners = new Set<() => void>();
    sessionStore.followShown({ shown: () => shown, onChange: (l) => (listeners.add(l), () => listeners.delete(l)) });
    sessionStore.pressOnScreen("b");
    shown = "b";
    for (const l of listeners) l();
    // The pane moves on: nothing holds b on screen any longer.
    shown = null;
    for (const l of listeners) l();
    link.holdEvents = [];
    void sessionStore.ensureLoaded("bg", "prefetch").catch(() => undefined);
    void sessionStore.ensureLoaded("b", "prefetch").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(link.calls.filter((c) => c.method === "session.events").map((c) => (c.params as { sessionId: string }).sessionId)).toEqual(["bg"]);
  });

  it("Retry on a load waiting its turn starts it now", async () => {
    const { asked } = await masterWithChild();
    void sessionStore.ensureLoaded("c", "byId").catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m"]);
    sessionStore.retryLoad("c");
    await new Promise((r) => setTimeout(r, 0));
    expect(asked()).toEqual(["m", "c"]);
  });

  it("a page longer than a slice folds across tasks, whole and in order", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.pageRows = 2_000;
    link.events.set("s1", turns("s1", 1_000));
    await boot(link);
    const realNow = performance.now.bind(performance);
    let tick = 0;
    // Every row "takes" 1 ms, so the fold yields every FOLD_SLICE_MS rows.
    const spy = vi.spyOn(performance, "now").mockImplementation(() => (tick += 1));
    let yields = 0;
    const realSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      if (!ms) yields++;
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);
    try {
      await sessionStore.ensureLoaded("s1");
    } finally {
      spy.mockRestore();
      timeoutSpy.mockRestore();
      void realNow;
    }
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks).toHaveLength(2_000);
    expect(blocks[0].text).toBe("prompt 1");
    expect(blocks.at(-1)!.text).toBe("answer 1000");
    expect(yields).toBeGreaterThan(100);
  });
});

describe("remote profile: what a page costs to fold", () => {
  /** The fold's own count of blocks read and copied (fold.ts `foldProbe`). */
  const visitsOf = async (run: () => Promise<unknown>): Promise<number> => {
    foldProbe.visits = 0;
    await run();
    return foldProbe.visits;
  };
  // One slice a page, whatever the machine's speed: the count below is of the fold, not of the clock.
  const oneSlice = (): (() => void) => {
    const spy = vi.spyOn(performance, "now").mockReturnValue(0);
    return () => spy.mockRestore();
  };

  it("a resume page into a long thread copies its blocks once a slice, not once a row", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.pageRows = 4_000;
    link.events.set("s1", turns("s1", 2_000));
    await boot(link);
    const restore = oneSlice();
    try {
      sessionStore.setMounted(["s1"]);
      await sessionStore.ensureLoaded("s1");
      expect(sessionStore.get("s1")!.blocks).toHaveLength(4_000);
      // The gap after a cut: 1,000 rows more, answered as one resume page.
      const gap = turns("s1", 500, 4_001);
      link.events.set("s1", [...link.events.get("s1")!, ...gap]);
      const visits = await visitsOf(async () => {
        link.open();
        await vi.waitFor(() => expect(sessionStore.get("s1")!.blocks).toHaveLength(5_000));
      });
      // Row by row this was 1,000 copies of 4,000 to 5,000 blocks: over 4,000,000.
      expect(visits).toBeLessThan(40_000);
    } finally {
      restore();
    }
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks[3_999].text).toBe("answer 2000");
    expect(blocks[4_000].text).toBe("prompt 1");
    expect(blocks.at(-1)!.text).toBe("answer 500");
    expect(new Set(blocks.map((b) => b.id)).size).toBe(5_000);
  });

  it("an older page refolds the kept rows once, through one builder", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.pageRows = 2_000;
    link.events.set("s1", turns("s1", 5_000));
    await boot(link);
    const restore = oneSlice();
    try {
      await sessionStore.ensureLoaded("s1");
      const visits = await visitsOf(() => sessionStore.loadOlder("s1"));
      expect(sessionStore.get("s1")!.blocks).toHaveLength(4_000);
      // 4,000 rows refolded: row by row it copied the growing blocks 4,000 times (8,000,000 visits).
      expect(visits).toBeLessThan(40_000);
    } finally {
      restore();
    }
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks[0].text).toBe("prompt 3001");
    expect(blocks.at(-1)!.text).toBe("answer 5000");
  });
});

describe("remote profile: climbing to the top", () => {
  /** A 30,000-row agent thread in two turns, the soak's long scene (perfThread). */
  const agentLog = (id: string, rows = 30_000): EventRow[] =>
    perfThread(id, { rows, turns: 2, seed: 7 }).map((event, i) => ({ sessionId: id, seq: i + 1, ts: 1_000 + i, event }));
  /** Every row handed to a fold builder: what the climb costs, by rows. */
  const countAdds = () => {
    const real = FoldBuilder.prototype.add;
    const counter = { rows: 0, restore: () => void (FoldBuilder.prototype.add = real) };
    FoldBuilder.prototype.add = function (this: FoldBuilder, r: EventRow) {
      counter.rows++;
      return real.call(this, r);
    };
    return counter;
  };
  const olderAsks = () =>
    link.calls.filter((c) => c.method === "session.events" && (c.params as { beforeSeq?: number }).beforeSeq !== undefined);

  it("a run gathers at least the rows loaded, and goes on to the top when the next run would reach it", () => {
    expect(olderRunDone(300, 299, 10_000)).toBe(false);
    expect(olderRunDone(300, 300, 10_000)).toBe(true);
    // 600 loaded after this run, 500 left: the next run would end at the first row, so this one does.
    expect(olderRunDone(300, 300, 500)).toBe(false);
    expect(olderRunDone(300, 300, 600)).toBe(true);
  });

  it("paging to the top of 30,000 rows folds them about once and a half, each once and in order", async () => {
    // The host's own cap: 300 rows a page (HISTORY_PAGE_ROWS), the tail too.
    link.pageRows = 300;
    const log = agentLog("s1");
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", log);
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const whole = (() => {
      foldProbe.visits = 0;
      foldPage(emptyFold(), log, "/repo");
      return foldProbe.visits;
    })();
    const adds = countAdds();
    foldProbe.visits = 0;
    let runs = 0;
    try {
      while (await sessionStore.loadOlder("s1")) runs++;
      runs++;
    } finally {
      adds.restore();
    }
    // Every page asked once: 29,700 rows below the tail at 300 a page.
    expect(olderAsks()).toHaveLength(99);
    // Runs fold at 600, 1,200, 2,400, 4,800, 9,600 rows, then all 30,000: 48,600 rows in six refolds.
    expect(runs).toBe(6);
    expect(adds.rows).toBe(48_600);
    // The bound the store holds: at most twice the rows (a refold a page was 50 times them).
    expect(adds.rows).toBeLessThanOrEqual(2 * log.length);
    expect(foldProbe.visits).toBeLessThanOrEqual(2 * whole);
    // Once and in order: the same blocks as one fold of the whole log.
    const blocks = sessionStore.get("s1")!.blocks;
    const expected = foldPage(emptyFold(), log, "/repo").blocks;
    expect(blocks.map((b) => b.id)).toEqual(expected.map((b) => b.id));
    expect(sessionStore.hasOlderHistory("s1")).toBe(false);
  });

  it("never two older asks in flight, however many presses, scrolls and jumps ask", async () => {
    link.pageRows = 4;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 40));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    let out = 0;
    let most = 0;
    const real = link.request.bind(link);
    link.request = <T,>(method: string, params?: unknown): Promise<T> => {
      if (method !== "session.events" || (params as { beforeSeq?: number }).beforeSeq === undefined) return real<T>(method, params);
      out++;
      most = Math.max(most, out);
      return new Promise<T>((resolve) => setTimeout(() => resolve(real<T>(method, params)), 1)).finally(() => out--);
    };
    await Promise.all([
      sessionStore.loadOlder("s1"),
      sessionStore.loadOlder("s1"),
      sessionStore.loadOlder("s1", 3),
      sessionStore.loadOlder("s1"),
      sessionStore.loadOlder("s1", 1),
    ]);
    expect(most).toBe(1);
    expect(sessionStore.get("s1")!.blocks).toHaveLength(80);
    expect(new Set(olderAsks().map((c) => (c.params as { beforeSeq: number }).beforeSeq)).size).toBe(olderAsks().length);
  });

  it("no task of the climb folds more than a slice", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", agentLog("s1", 6_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    // A page comes off the socket in a task of its own, as it does over a link.
    const answer = link.request.bind(link);
    link.request = <T,>(method: string, params?: unknown): Promise<T> =>
      new Promise<T>((resolve) => setTimeout(() => resolve(answer<T>(method, params)), 0));
    // Every read of the clock "takes" 1 ms: a slice is FOLD_SLICE_MS rows, give or take one.
    let tick = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (tick += 1));
    // A task ends at the next macrotask: each task's rows are counted apart.
    const tasks: number[] = [];
    let current: number | null = null;
    const real = FoldBuilder.prototype.add;
    FoldBuilder.prototype.add = function (this: FoldBuilder, r: EventRow) {
      if (current === null) {
        current = tasks.push(0) - 1;
        setTimeout(() => (current = null), 0);
      }
      tasks[current]++;
      return real.call(this, r);
    };
    try {
      while (await sessionStore.loadOlder("s1"));
    } finally {
      FoldBuilder.prototype.add = real;
      clock.mockRestore();
    }
    expect(sessionStore.get("s1")!.blocks.length).toBeGreaterThan(0);
    expect(tasks.length).toBeGreaterThan(100);
    expect(Math.max(...tasks)).toBeLessThanOrEqual(FOLD_SLICE_MS + 1);
  });
});

describe("remote profile: a jump to an old search hit", () => {
  const olderAsks = () =>
    link.calls.filter((c) => c.method === "session.events" && (c.params as { beforeSeq?: number }).beforeSeq !== undefined);
  afterEach(() => void takeTranscriptJump("s1"));

  it("a hit at row 500 of 30,000 opens a window there in one ask, folds its rows alone, and lands on its block", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    requestTranscriptJump("s1", 500);
    const jump = pendingTranscriptJump("s1")!;
    expect(blockForSeq(sessionStore.get("s1")!.blocks, 500)).toBeNull();
    const tail = sessionStore.get("s1")!.blocks;
    const adds = { rows: 0 };
    const real = FoldBuilder.prototype.add;
    FoldBuilder.prototype.add = function (this: FoldBuilder, r: EventRow) {
      adds.rows++;
      return real.call(this, r);
    };
    try {
      expect(pageTowardJump(jump, sessionStore)).toBe(true);
      // Asked again while the run is out (each blocks change re-runs the effect): nothing more.
      expect(pageTowardJump(jump, sessionStore)).toBe(true);
      await vi.waitFor(() => expect(sessionStore.gap("s1")).not.toBeNull());
    } finally {
      FoldBuilder.prototype.add = real;
    }
    // One ask for the 300 rows before 650, and those rows folded once.
    expect(olderAsks().map((c) => c.params)).toEqual([{ sessionId: "s1", afterSeq: 0, beforeSeq: 650, tail: HISTORY_PAGE_ROWS }]);
    expect(adds.rows).toBe(300);
    expect(sessionStore.gap("s1")).toEqual({ after: 649, before: 29_701 });
    expect(sessionStore.olderBefore("s1")).toBe(350);
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blockForSeq(blocks, 500)).toMatchObject({ role: "assistant", text: "answer 250", seq: 500 });
    // The window, the gap, and the tail's blocks untouched.
    expect(blocks).toHaveLength(601);
    expect(blocks[300]).toBe(GAP_BLOCK);
    expect(blocks.slice(301)).toEqual(tail);
    blocks.slice(301).forEach((b, i) => expect(b).toBe(tail[i]));
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length);
    // The jump still waits for the transcript to take it, and nothing else is asked for it.
    expect(pendingTranscriptJump("s1")).toBe(jump);
    expect(pageTowardJump(jump, sessionStore)).toBe(false);
    expect(sessionStore.isComplete("s1")).toBe(false);
  });

  it("a push while the window is open folds into the tail, and the cursor stays the tail's", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 500);
    link.append(row("s1", 30_001, { type: "user-text", text: "prompt live" }));
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks.at(-1)).toMatchObject({ role: "user", text: "prompt live", seq: 30_001 });
    expect(blocks[300]).toBe(GAP_BLOCK);
    expect(blocks).toHaveLength(602);
    // A resume asks from the tail's last row, never from the window's.
    await sessionStore.resync(link);
    const resumes = link.calls.filter((c) => c.method === "session.events" && (c.params as { afterSeq?: number }).afterSeq === 30_001);
    expect(resumes.length).toBeGreaterThan(0);
  });

  it("the climb to the top goes on in front of the window, and the gap fills forward into one exact fold", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 3_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    expect(await sessionStore.openWindow("s1", 2_000)).toBe(true);
    expect(sessionStore.gap("s1")).toEqual({ after: 2_149, before: 5_701 });
    while (await sessionStore.loadOlder("s1"));
    let blocks = sessionStore.get("s1")!.blocks;
    expect(sessionStore.olderBefore("s1")).toBeNull();
    expect(blocks[0]).toMatchObject({ seq: 1, text: "prompt 1" });
    expect(blocks.indexOf(GAP_BLOCK)).toBe(2_149);
    // A push meanwhile, then the gap a run at a time until it closes.
    link.append(row("s1", 6_001, { type: "user-text", text: "prompt live" }));
    while (await sessionStore.loadLater("s1"));
    blocks = sessionStore.get("s1")!.blocks;
    expect(sessionStore.gap("s1")).toBeNull();
    expect(blocks).not.toContain(GAP_BLOCK);
    expect(blocks).toHaveLength(6_001);
    const seqs = blocks.map((b) => b.seq!);
    expect(seqs).toEqual(Array.from({ length: 6_001 }, (_, i) => i + 1));
    expect(sessionStore.isComplete("s1")).toBe(true);
    // Every row once in the asks forward, from the window's last row to the tail's first.
    const later = link.calls.filter((c) => c.method === "session.events" && (c.params as { limit?: number }).limit !== undefined);
    expect(later[0].params).toMatchObject({ afterSeq: 2_149, beforeSeq: 5_701, limit: HISTORY_PAGE_ROWS });
  });

  it("a hit in the gap near the window pages forward to it; a far one opens a window there instead", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 500);
    requestTranscriptJump("s1", 1_200);
    expect(pageTowardJump(pendingTranscriptJump("s1")!, sessionStore)).toBe(true);
    await vi.waitFor(() => expect(sessionStore.gap("s1")!.after).toBeGreaterThanOrEqual(1_200));
    expect(blockForSeq(sessionStore.get("s1")!.blocks, 1_200)).toMatchObject({ seq: 1_200 });
    expect(sessionStore.olderBefore("s1")).toBe(350);
    takeTranscriptJump("s1");
    requestTranscriptJump("s1", 20_000);
    expect(pageTowardJump(pendingTranscriptJump("s1")!, sessionStore)).toBe(true);
    await vi.waitFor(() => expect(sessionStore.gap("s1")).toEqual({ after: 20_149, before: 29_701 }));
    expect(sessionStore.olderBefore("s1")).toBe(19_850);
    expect(blockForSeq(sessionStore.get("s1")!.blocks, 20_000)).toMatchObject({ seq: 20_000 });
  });

  it("a turn that ends in the tail closes no turn of the window's", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 500);
    link.append(row("s1", 30_001, { type: "turn-complete" } as never));
    const blocks = sessionStore.get("s1")!.blocks;
    const gap = blocks.indexOf(GAP_BLOCK);
    expect(gap).toBe(300);
    expect(blocks.slice(0, gap).filter((b) => b.role === "user" && b.doneTs !== undefined)).toEqual([]);
    expect(blocks.slice(gap + 1).filter((b) => b.role === "user").every((b) => b.doneTs !== undefined)).toBe(true);
  });

  it("a window that climbed to the top still opens another in its gap", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 200);
    while (await sessionStore.loadOlder("s1"));
    expect(sessionStore.olderBefore("s1")).toBeNull();
    requestTranscriptJump("s1", 20_000);
    expect(pageTowardJump(pendingTranscriptJump("s1")!, sessionStore)).toBe(true);
    await vi.waitFor(() => expect(sessionStore.gap("s1")).toEqual({ after: 20_149, before: 29_701 }));
    // The new window has rows above it again: the climb starts over from it.
    expect(sessionStore.olderBefore("s1")).toBe(19_850);
    expect(blockForSeq(sessionStore.get("s1")!.blocks, 20_000)).toMatchObject({ seq: 20_000 });
  });

  it("a hit just above the tail of an open window joins its page to the tail and closes the gap", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 500);
    requestTranscriptJump("s1", 29_650);
    expect(pageTowardJump(pendingTranscriptJump("s1")!, sessionStore)).toBe(true);
    await vi.waitFor(() => expect(sessionStore.gap("s1")).toBeNull());
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks).not.toContain(GAP_BLOCK);
    expect(blocks.map((b) => b.seq!)).toEqual(Array.from({ length: 600 }, (_, i) => 29_401 + i));
    expect(sessionStore.olderBefore("s1")).toBe(29_401);
  });

  it("a hit near the tail pages older rows as before, with no window", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    requestTranscriptJump("s1", 28_800);
    expect(pageTowardJump(pendingTranscriptJump("s1")!, sessionStore)).toBe(true);
    await vi.waitFor(() => expect(sessionStore.olderBefore("s1")).toBe(28_501));
    expect(sessionStore.gap("s1")).toBeNull();
    expect(olderAsks()).toHaveLength(4);
  });

  it("a resume that starts over drops the window with the fold", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 15_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    await sessionStore.openWindow("s1", 500);
    link.resume = { rows: turns("s1", 2, 30_101), moreBefore: true, moreAfter: false, reset: true };
    await sessionStore.resync(link);
    expect(sessionStore.gap("s1")).toBeNull();
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks.map((b) => b.seq)).toEqual([30_101, 30_102, 30_103, 30_104]);
  });

  it("loadOlder toward a seq stops after JUMP_PAGES pages", async () => {
    link.pageRows = 300;
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 30_000));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    expect(await sessionStore.loadOlder("s1", 500)).toBe(true);
    expect(olderAsks()).toHaveLength(JUMP_PAGES);
    expect(sessionStore.olderBefore("s1")).toBe(59_701 - JUMP_PAGES * 300);
    const blocks = sessionStore.get("s1")!.blocks;
    expect(blocks).toHaveLength(300 + JUMP_PAGES * 300);
    // Usable: Load earlier goes on from there (fewer rows remain than are loaded, so to the top), rows once and in order.
    expect(await sessionStore.loadOlder("s1")).toBe(false);
    const seqs = sessionStore.get("s1")!.blocks.map((b) => b.seq!);
    expect(seqs).toHaveLength(60_000);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });
});

describe("remote profile: a cold open's lost answer", () => {
  afterEach(() => vi.useRealTimers());

  /** s1 listed, its first session.events held; returns the release of that answer. */
  async function lostOpen(): Promise<(() => void)[]> {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 2));
    link.pageRows = 300;
    await boot(link);
    vi.useFakeTimers();
    const first: (() => void)[] = [];
    link.holdNext = first;
    void sessionStore.ensureLoaded("s1", "load").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(link.count("session.events")).toBe(1);
    return first;
  }

  const texts = (): string[] => sessionStore.get("s1")!.blocks.map((b) => b.text ?? "");

  it("a link that never answers the first ask paints by the second at the deadline, each row once", async () => {
    await lostOpen();
    // A row lands while both asks are out: it is pushed (the first ask subscribed) and in the second's page.
    link.append(row("s1", 5, { type: "user-text", text: "prompt 3" }));
    await vi.advanceTimersByTimeAsync(8_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(link.count("session.events")).toBeGreaterThanOrEqual(2);
    expect(sessionStore.get("s1")!.load?.phase).toBe("loaded");
    expect(texts()).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "prompt 3"]);
    expect(link.subscribed).toEqual(new Set(["s1"]));
    link.append(row("s1", 6, { type: "assistant-text", text: "answer 3", delta: false }));
    await vi.advanceTimersByTimeAsync(0);
    expect(texts()).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "prompt 3", "answer 3"]);
  });

  it("the first answer landing after the second: each row folded once, each later push received once", async () => {
    const first = await lostOpen();
    await vi.advanceTimersByTimeAsync(8_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(texts()).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
    for (const release of first) release();
    await vi.advanceTimersByTimeAsync(0);
    expect(texts()).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2"]);
    const pushes: number[] = [];
    const off = link.onPush((p) => p.push === "event" && pushes.push(p.row.seq));
    link.append(row("s1", 5, { type: "user-text", text: "prompt 3" }));
    await vi.advanceTimersByTimeAsync(0);
    off();
    expect(pushes).toEqual([5]);
    expect(texts()).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "prompt 3"]);
    // The second ask did not subscribe; the host holds one subscription.
    const events = link.calls.filter((c) => c.method === "session.events").map((c) => c.params as { subscribe?: boolean });
    expect(events.filter((e) => e.subscribe)).toHaveLength(1);
    expect(link.subscribed).toEqual(new Set(["s1"]));
  });
});

describe("remote profile: a resume after the host lost rows", () => {
  it("names the time of its last row, and the reset page leaves no row of the lost run and no row twice", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.pageRows = 300;
    link.events.set("s1", turns("s1", 3));
    await boot(link);
    sessionStore.setMounted(["s1"]);
    await sessionStore.ensureLoaded("s1");
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "prompt 3", "answer 3"]);
    // The host died after pushing seqs 5 and 6 and before writing them: its next rows took those seqs, at other times.
    const reborn = (seq: number, event: EventRow["event"]): EventRow => ({ sessionId: "s1", seq, ts: 9_000 + seq, event });
    link.events.set("s1", [
      ...turns("s1", 2),
      reborn(5, { type: "user-text", text: "again 3" }),
      reborn(6, { type: "assistant-text", text: "again answer 3", delta: false }),
      reborn(7, { type: "user-text", text: "prompt 4" }),
    ]);
    link.holdEvents = [];
    link.open();
    await new Promise((r) => setTimeout(r, 0));
    const resume = link.calls.filter((c) => c.method === "session.events").at(-1)!.params as { afterSeq: number; afterTs?: number };
    expect(resume).toMatchObject({ afterSeq: 6, afterTs: 1_006 });
    // A row of the new run pushed while the page is out folds once, after it.
    link.push({ push: "event", row: reborn(7, { type: "user-text", text: "prompt 4" }) });
    const held = link.holdEvents;
    link.holdEvents = null;
    for (const release of held) release();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(sessionStore.get("s1")!.blocks.map((b) => b.text)).toEqual(["prompt 1", "answer 1", "prompt 2", "answer 2", "again 3", "again answer 3", "prompt 4"]);
    // The next resume names the new run's time at its cursor.
    link.holdEvents = [];
    link.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(link.calls.filter((c) => c.method === "session.events").at(-1)!.params).toMatchObject({ afterSeq: 7, afterTs: 9_007 });
  });
});

describe("remote profile: bodies off the wire", () => {
  it("a tool row shows the first line, fetches the body when asked, and is whole after", async () => {
    const output = "first line\nsecond line\nthird line";
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", [
      row("s1", 1, { type: "tool-call", callId: "c1", name: "Bash", input: { command: "ls" } }),
      row("s1", 2, {
        type: "tool-result",
        callId: "c1",
        output: omitted(output) as unknown as string,
        isError: false,
      }),
    ]);
    link.full.set("s1:2", row("s1", 2, { type: "tool-result", callId: "c1", output, isError: false }));
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const block = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "c1")!;
    expect(block.tool?.detail).toBe("first line");
    expect(block.tool?.omitted).toEqual({ sessionId: "s1", seqs: [2], bytes: output.length });

    await sessionStore.loadRowBodies(block);
    const whole = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "c1")!;
    expect(whole.id).toBe(block.id);
    expect(whole.tool?.detail).toBe(output);
    expect(whole.tool?.omitted).toBeUndefined();
    expect(link.count("session.rowBody")).toBe(1);
    // Asking again costs nothing: the block is whole.
    await sessionStore.loadRowBodies(whole);
    expect(link.count("session.rowBody")).toBe(1);
  });

  it("an edit whose strings left the wire keeps its counts and comes back whole", async () => {
    const oldText = "a\nb\nc";
    const newText = "x\ny\nz\nw";
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", [
      row("s1", 1, {
        type: "tool-call",
        callId: "e1",
        name: "Edit",
        input: { file_path: "/repo/a.ts", old_string: omitted(oldText), new_string: omitted(newText) },
        preview: { kind: "write", path: "/repo/a.ts", fileName: "a.ts", additions: 4, deletions: 3 },
      }),
      row("s1", 2, { type: "tool-result", callId: "e1", output: "ok", isError: false }),
    ]);
    link.full.set(
      "s1:1",
      row("s1", 1, {
        type: "tool-call",
        callId: "e1",
        name: "Edit",
        input: { file_path: "/repo/a.ts", old_string: oldText, new_string: newText },
        preview: { kind: "write", path: "/repo/a.ts", fileName: "a.ts", additions: 4, deletions: 3 },
      }),
    );
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const block = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "e1")!;
    expect(block.tool?.omitted?.seqs).toEqual([1]);
    expect(block.tool?.preview?.additions).toBe(4);
    expect(block.tool?.preview?.deletions).toBe(3);
    expect(block.tool?.status).toBe("completed");

    await sessionStore.loadRowBodies(block);
    const whole = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "e1")!;
    expect((whole.tool?.input as { old_string: string }).old_string).toBe(oldText);
    expect(whole.tool?.omitted).toBeUndefined();
    expect(whole.tool?.status).toBe("completed");
  });

  it("a body the server cannot give back marks the block failed, not loading", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", [
      row("s1", 1, { type: "tool-call", callId: "c1", name: "Bash", input: { command: "ls" } }),
      row("s1", 2, { type: "tool-result", callId: "c1", output: omitted("gone\nx") as unknown as string, isError: false }),
    ]);
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const block = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "c1")!;
    await sessionStore.loadRowBodies(block);
    const after = sessionStore.get("s1")!.blocks.find((b) => b.tool?.callId === "c1")!;
    expect(after.tool?.omitted).toMatchObject({ seqs: [2], loading: false, failed: true });
  });
});

describe("remote profile: the load phase", () => {
  afterEach(() => vi.useRealTimers());

  it("a socket that is down keeps the thread loading (slow after 8 s) and the load starts when it opens", async () => {
    vi.useFakeTimers();
    link.pages = [[wireMeta()]];
    link.events.set("s1", turns("s1", 2));
    await boot(link);
    link.connected = false;
    const since = Date.now();
    await expect(sessionStore.ensureLoaded("s1", "pane")).rejects.toThrow("not connected");
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "loading", since, attempt: 0 });
    expect(link.count("session.events")).toBe(0);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(sessionStore.get("s1")?.load?.phase).toBe("slow");
    link.connected = true;
    link.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionStore.get("s1")?.load).toEqual({ phase: "loaded", since, attempt: 0, empty: false });
    expect(sessionStore.get("s1")?.blocks.length).toBeGreaterThan(0);
  });

  it("a socket that comes back cuts a failed load's wait short without resetting its count", async () => {
    vi.useFakeTimers();
    link.pages = [[wireMeta()]];
    link.events.set("s1", turns("s1", 2));
    await boot(link);
    const request = link.request.bind(link);
    let failures = 3;
    link.request = <T,>(method: string, params?: unknown): Promise<T> =>
      method === "session.events" && failures-- > 0 ? Promise.reject(new ConnectionLostError("connection closed")) : request<T>(method, params);
    await sessionStore.ensureLoaded("s1").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 2, retryAt: Date.now() + 2_000 });
    link.connected = false;
    await vi.advanceTimersByTimeAsync(2_000);
    // The retry found the socket down: still failed, the count goes on.
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 3, error: "not connected", retryAt: Date.now() + 4_000 });
    link.connected = true;
    link.open();
    await vi.advanceTimersByTimeAsync(0);
    // The third failure is used up by the open's attempt; the fourth try loads.
    expect(sessionStore.get("s1")?.load).toMatchObject({ phase: "failed", attempt: 4, retryAt: Date.now() + 8_000 });
    await vi.advanceTimersByTimeAsync(8_000);
    expect(sessionStore.get("s1")?.load?.phase).toBe("loaded");
  });
});

/** A master's log: it is woken by its batch's reports, never by the person,
 *  so the newest turns carry no user-text row. */
function masterLog(sessionId: string, turns = 3): EventRow[] {
  const out: EventRow[] = [];
  let seq = 1;
  for (let t = 1; t <= turns; t++) {
    out.push(row(sessionId, seq++, { type: "agent-report", agentId: `c${t}`, title: `child ${t}`, status: "idle" } as never));
    out.push(row(sessionId, seq++, { type: "thinking", text: `weighing ${t}`, delta: false, msgId: `m${t}`, blockIndex: 0 } as never));
    out.push(row(sessionId, seq++, { type: "assistant-text", text: `landed ${t}`, delta: false, msgId: `m${t}`, blockIndex: 1 } as never));
    out.push(row(sessionId, seq++, { type: "turn-complete" } as never));
  }
  return out;
}

describe("remote profile: a master woken only by reports", () => {
  it("its first page folds to blocks", async () => {
    link.pages = [[wireMeta({ id: "m", isMaster: true, status: "watching" })]];
    link.events.set("m", masterLog("m"));
    await boot(link);
    await sessionStore.ensureLoaded("m");
    const s = sessionStore.get("m")!;
    expect(s.blocks.length).toBeGreaterThan(0);
    expect(s.blocks.some((b) => b.text === "landed 3")).toBe(true);
    expect(s.load).toMatchObject({ phase: "loaded", empty: false });
    expect(sessionStore.hasOlderHistory("m")).toBe(true);
    await sessionStore.loadOlder("m");
    expect(sessionStore.get("m")!.blocks.some((b) => b.text === "landed 2")).toBe(true);
  });

  it("reopened while a reconnect's resume for its unloaded transcript is still out: the reopen paints its own page", async () => {
    link.pages = [[wireMeta({ id: "m", isMaster: true, status: "watching" })]];
    link.events.set("m", masterLog("m"));
    link.pageRows = 50;
    await boot(link);
    await sessionStore.ensureLoaded("m");
    expect(sessionStore.get("m")!.blocks.length).toBeGreaterThan(0);
    // The host restarts: the socket comes back and the kept transcript
    // replays its gap, which the host is slow to answer.
    link.holdEvents = [];
    link.open();
    await new Promise((r) => setTimeout(r, 0));
    const held = link.holdEvents;
    expect(held).toHaveLength(1);
    // Its tab leaves the kept set and the transcript unloads, the resume still out.
    sessionStore.setMounted([]);
    (sessionStore as unknown as { unloadOutsideMounted(): void }).unloadOutsideMounted();
    expect(sessionStore.get("m")!.blocks).toEqual([]);
    // The person opens it again.
    const opened = sessionStore.ensureLoaded("m");
    link.holdEvents = null;
    for (const release of held) release();
    await opened;
    const s = sessionStore.get("m")!;
    expect(s.blocks.some((b) => b.text === "landed 3")).toBe(true);
    expect(s.load).toMatchObject({ phase: "loaded", empty: false });
  });

  it("a load that ends with no page for it tries again instead of reading as an empty thread", async () => {
    link.pages = [[wireMeta({ id: "m", isMaster: true, status: "watching" })]];
    link.events.set("m", masterLog("m"));
    await boot(link);
    const store = sessionStore as unknown as { replayGap(): Promise<void> };
    vi.spyOn(store, "replayGap").mockResolvedValueOnce(undefined);
    await expect(sessionStore.ensureLoaded("m")).rejects.toThrow("no answer yet");
    expect(sessionStore.get("m")!.load).toMatchObject({ phase: "failed", error: "no answer yet" });
    expect(sessionStore.get("m")!.load?.retryAt).toBeGreaterThan(0);
    sessionStore.retryLoad("m");
    await sessionStore.ensureLoaded("m");
    expect(sessionStore.get("m")!.blocks.length).toBeGreaterThan(0);
  });

  it("a thread the host has no rows for reads empty", async () => {
    link.pages = [[wireMeta({ id: "new" })]];
    await boot(link);
    await sessionStore.ensureLoaded("new");
    expect(sessionStore.get("new")!.load).toMatchObject({ phase: "loaded", empty: true });
  });

  it("a remote cold open requests COLD_OPEN_TAIL_ROWS alone on the first RTT and sends queue.list after it lands", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 60));
    await boot(link);
    const before = link.calls.length;
    await sessionStore.ensureLoaded("s1", "open");
    const after = link.calls.slice(before);
    const evIdx = after.findIndex((c) => c.method === "session.events");
    const qIdx = after.findIndex((c) => c.method === "queue.list");
    expect(evIdx).toBeGreaterThanOrEqual(0);
    expect(qIdx).toBeGreaterThan(evIdx);
    expect(after[evIdx].params).toMatchObject({ sessionId: "s1", afterSeq: 0, tail: 60, subscribe: true });
  });

  it("local tail cache paints synchronously on reopen after unload and reconciles with afterSeq", async () => {
    const ids = Array.from({ length: KEEP_RECENT + 2 }, (_, i) => `c${i}`);
    link.pages = [ids.map((id) => wireMeta({ id }))];
    for (const id of ids) link.events.set(id, turns(id, 3));
    await boot(link);
    for (const id of ids) {
      sessionStore.pressOnScreen(id);
      sessionStore.setMounted([id]);
      await sessionStore.ensureLoaded(id, "open");
    }
    vi.useFakeTimers();
    try {
      sessionStore.setMounted([]);
      await vi.advanceTimersByTimeAsync(3_100);
    } finally {
      vi.useRealTimers();
    }
    const evicted = ids[0]!;
    expect(sessionStore.get(evicted)?.loaded).toBe(false);
    expect(sessionStore.get(evicted)?.blocks).toEqual([]);
    expect(transcriptTailCache.has(link.environmentId, evicted)).toBe(true);

    // Add one new turn on the host while evicted.
    const existing = link.events.get(evicted)!;
    const nextSeq = existing[existing.length - 1]!.seq + 1;
    link.events.set(evicted, [
      ...existing,
      { sessionId: evicted, seq: nextSeq, ts: 9_000, event: { type: "user-text", text: "after cache" } },
      { sessionId: evicted, seq: nextSeq + 1, ts: 9_001, event: { type: "turn-complete" } },
    ]);

    // Hold the network response to verify synchronous 0-ms paint from cache before the host replies.
    const gate: (() => void)[] = [];
    link.holdEvents = gate;
    const before = link.calls.length;
    sessionStore.pressOnScreen(evicted);
    const load = sessionStore.ensureLoaded(evicted, "open");
    // Blocks are painted synchronously before any network reply!
    expect(sessionStore.get(evicted)?.blocks.length).toBeGreaterThan(0);
    expect(sessionStore.get(evicted)?.loaded).toBe(false);

    await vi.waitFor(() => expect(gate.length).toBeGreaterThan(0));
    link.holdEvents = null;
    for (const release of gate) release();
    await load;
    expect(sessionStore.get(evicted)?.loaded).toBe(true);
    expect(sessionStore.get(evicted)?.blocks.at(-1)).toMatchObject({ role: "user", text: "after cache" });
    const evCall = link.calls.slice(before).find((c) => c.method === "session.events");
    expect(evCall?.params).toMatchObject({ sessionId: evicted, afterSeq: nextSeq - 1, subscribe: true });
  });

  it("warmTailCache caches a remote thread without subscribing or marking it loaded, then opens synchronously", async () => {
    link.pages = [[wireMeta({ id: "w1" }), wireMeta({ id: "w2" })]];
    link.events.set("w1", turns("w1", 2));
    link.events.set("w2", turns("w2", 2));
    await boot(link);
    sessionStore.setMounted(["w1"]);
    await sessionStore.ensureLoaded("w1", "open");
    expect(sessionStore.loadedCount()).toBe(1);

    const warmed = await sessionStore.warmTailCache("w2");
    expect(warmed).toBe(true);
    expect(sessionStore.loadedCount()).toBe(1);
    expect(sessionStore.get("w2")?.loaded).toBeFalsy();
    expect(link.subscribed.has("w2")).toBe(false);
    expect(transcriptTailCache.has(link.environmentId, "w2")).toBe(true);

    const gate: (() => void)[] = [];
    link.holdEvents = gate;
    sessionStore.pressOnScreen("w2");
    const load = sessionStore.ensureLoaded("w2", "open");
    // Sync paint from warm cache before network answers!
    expect(sessionStore.get("w2")?.blocks).toHaveLength(4);
    await vi.waitFor(() => expect(gate.length).toBeGreaterThan(0));
    link.holdEvents = null;
    for (const release of gate) release();
    await load;
    expect(sessionStore.get("w2")?.loaded).toBe(true);
    expect(sessionStore.get("w2")?.blocks).toHaveLength(4);
  });
});

it("resync reconciles the list cursor and replays mounted logs without reconnecting", async () => {
  link.pages = [[wireMeta({ id: "s1" })]];
  link.changes = { reset: true, seq: 1, generation: "g", sessions: [], removed: [] };
  link.events.set("s1", turns("s1", 1));
  await boot(link);
  await sessionStore.ensureLoaded("s1");
  const lists = link.count("session.list");
  link.changes = { reset: false, seq: 3, generation: "g", sessions: [wireMeta({ id: "s1", title: "changed while lagging" })], removed: [] };
  link.events.set("s1", turns("s1", 2));
  link.push({ push: "resync" });
  await vi.waitFor(() => {
    expect(sessionStore.get("s1")?.title).toBe("changed while lagging");
    expect(sessionStore.get("s1")?.blocks).toHaveLength(4);
  });
  expect(link.count("session.list")).toBe(lists);
  expect(link.calls.filter((c) => c.method === "session.changes").at(-1)?.params).toEqual({ afterSeq: 1, generation: "g" });
  expect(link.connected).toBe(true);
});

describe("remote paging resilience: interactive lane, hedge, linkDown retry, reconnect kick", () => {
  it("loadOlder passes shown: true for a drawn subthread so the host serves it on the interactive lane", async () => {
    link.pages = [[wireMeta({ id: "sub" })]];
    link.events.set("sub", turns("sub", 12));
    link.pageRows = 4;
    await boot(link);
    const stop = sessionStore.drawOnScreen("sub");
    try {
      await sessionStore.ensureLoaded("sub");
      const before = link.calls.length;
      expect(await sessionStore.loadOlder("sub")).toBe(true);
      const olderAsk = link.calls.slice(before).find((c) => c.method === "session.events");
      expect(olderAsk?.params).toMatchObject({ sessionId: "sub", shown: true });
    } finally {
      stop();
    }
  });

  it("loadOlder hedges a hung remote page past COLD_OPEN_DEADLINE_MS and aborts the losing first ask", async () => {
    link.pages = [[wireMeta({ id: "s1" })]];
    link.events.set("s1", turns("s1", 12));
    link.pageRows = 4;
    await boot(link);
    await sessionStore.ensureLoaded("s1");
    const orig = link.request.bind(link);
    const signals: Array<AbortSignal | undefined> = [];
    vi.spyOn(link, "request").mockImplementation((method, params, options?: { signal?: AbortSignal }) => {
      if (method === "session.events") signals.push(options?.signal);
      return orig(method, params);
    });
    vi.useFakeTimers();
    try {
      const held: (() => void)[] = [];
      link.holdNext = held;
      const before = link.calls.length;
      const loading = sessionStore.loadOlder("s1");
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await loading).toBe(true);
      const asks = link.calls.slice(before).filter((c) => c.method === "session.events");
      expect(asks.length).toBeGreaterThanOrEqual(2);
      // The losing first ask's AbortSignal is aborted as soon as the hedge wins so it never times out or retries.
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);
      for (const release of held) release();
    } finally {
      vi.useRealTimers();
    }
  });

  it("warmTailCache queued behind another fetch sends no duplicate session.events when pressOnScreen promotes it before ensureLoaded", async () => {
    link.pages = [[wireMeta({ id: "w1" }), wireMeta({ id: "w2" })]];
    link.events.set("w1", turns("w1", 2));
    link.events.set("w2", turns("w2", 2));
    await boot(link);
    // Hold w1's load in CatchUpLane so w2's warmTailCache queues behind it.
    const gate: (() => void)[] = [];
    link.holdNext = gate;
    const loadW1 = sessionStore.ensureLoaded("w1");
    await vi.waitFor(() => expect(gate).toHaveLength(1));
    const warmW2 = sessionStore.warmTailCache("w2");
    await Promise.resolve();
    // User clicks w2: pressOnScreen marks w2 onScreen and calls promoteShown() BEFORE ensureLoaded sets entry.wanted.
    sessionStore.pressOnScreen("w2");
    const loadW2 = sessionStore.ensureLoaded("w2", "open");
    for (const release of gate) release();
    await Promise.all([loadW1, warmW2, loadW2]);
    // Only ONE session.events (subscribed open) was sent for w2 — warmTailCache saw onScreen(id) and exited cleanly.
    const w2Asks = link.calls.filter((c) => c.method === "session.events" && (c.params as { sessionId?: string }).sessionId === "w2");
    expect(w2Asks).toHaveLength(1);
    expect(w2Asks[0]?.params).toMatchObject({ sessionId: "w2", subscribe: true });
  });

  it("retries a first load automatically after a relayed linkDown error instead of giving up", async () => {
    link.pages = [[wireMeta({ id: "relayed" })]];
    link.events.set("relayed", turns("relayed", 2));
    await boot(link);
    const orig = link.request.bind(link);
    let failedOnce = false;
    vi.spyOn(link, "request").mockImplementation((method, params) => {
      if (method === "session.events" && !failedOnce) {
        failedOnce = true;
        return Promise.reject(new Error("linkDown: the relay peer dropped"));
      }
      return orig(method, params);
    });
    await expect(sessionStore.ensureLoaded("relayed")).rejects.toThrow(/linkDown/);
    const load = sessionStore.get("relayed")?.load;
    expect(load?.phase).toBe("failed");
    expect(load?.retryAt).toBeGreaterThan(0);
    // Reconnect kicks the wanted load immediately.
    link.open();
    await vi.waitFor(() => {
      expect(sessionStore.get("relayed")?.loaded).toBe(true);
      expect(sessionStore.get("relayed")?.blocks.length).toBe(4);
    });
  });

  it("retries a resync hold after a relayed linkDown error instead of latching heldRefused", async () => {
    vi.useFakeTimers();
    try {
      link.pages = [[wireMeta({ id: "s1" })]];
      link.events.set("s1", turns("s1", 1));
      await boot(link);
      sessionStore.setMounted(["s1"]);
      await sessionStore.ensureLoaded("s1");
      const orig = link.request.bind(link);
      let failedOnce = false;
      vi.spyOn(link, "request").mockImplementation((method, params) => {
        if (method === "session.events" && !failedOnce) {
          failedOnce = true;
          return Promise.reject(new Error("linkDown: peer went away"));
        }
        return orig(method, params);
      });
      link.events.set("s1", turns("s1", 2));
      link.push({ push: "resync" });
      await vi.advanceTimersByTimeAsync(0);
      expect(failedOnce).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(0);
      expect(sessionStore.get("s1")?.blocks).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("kickWanted notifies reconnect listeners, clears head.failed, and retries an in-flight load from an older socket", async () => {
    link.pages = [[wireMeta({ id: "s1" }), wireMeta({ id: "s2" })]];
    link.events.set("s1", turns("s1", 12));
    link.events.set("s2", turns("s2", 2));
    link.pageRows = 4;
    await boot(link);
    // Fail loadOlder on s1 to set head.failed.
    await sessionStore.ensureLoaded("s1");
    const orig = link.request.bind(link);
    let failOlder = true;
    let rejectOldS2: ((e: Error) => void) | null = null;
    vi.spyOn(link, "request").mockImplementation((method, params) => {
      const p = params as { sessionId?: string; beforeSeq?: number } | undefined;
      if (method === "session.events" && p?.sessionId === "s1" && p.beforeSeq && failOlder) {
        failOlder = false;
        return Promise.reject(new ConnectionLostError("drop"));
      }
      if (method === "session.events" && p?.sessionId === "s2" && rejectOldS2 === null) {
        return new Promise((_resolve, reject) => {
          rejectOldS2 = reject;
        });
      }
      return orig(method, params);
    });
    expect(await sessionStore.loadOlder("s1")).toBe(true);
    expect(sessionStore.olderFailed("s1")).toBe(true);
    // Start a first load on s2 on socket 1 that stays in flight while socket 2 opens (route swap).
    const firstLoad = sessionStore.ensureLoaded("s2").catch(() => undefined);
    await vi.waitFor(() => expect(rejectOldS2).not.toBeNull());
    const reconnected: string[] = [];
    const off = sessionStore.onEnvironmentReconnected((env) => reconnected.push(env));
    try {
      link.open();
      expect(reconnected).toEqual([link.environmentId]);
      expect(sessionStore.olderFailed("s1")).toBe(false);
      // Now the stale socket-1 request settles with a failure; kickWanted retries on socket 2 immediately.
      rejectOldS2!(new ConnectionLostError("old socket closed"));
      await firstLoad;
      await vi.waitFor(() => {
        expect(sessionStore.get("s2")?.loaded).toBe(true);
        expect(sessionStore.get("s2")?.blocks).toHaveLength(4);
      });
      // And s1's older history loads cleanly now that head.failed was cleared.
      expect(await sessionStore.loadOlder("s1")).toBe(true);
      expect(sessionStore.get("s1")?.blocks.length).toBeGreaterThan(4);
    } finally {
      off();
    }
  });
});
