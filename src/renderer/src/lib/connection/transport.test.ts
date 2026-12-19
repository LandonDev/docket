import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionLostError, TimeoutError, Transport, requestTimeoutMs, setWindowProof, type SocketLike } from "./transport";
import { frameRing } from "./frameRing";
import type { CloseReason } from "./types";

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closedWith: [number?, string?] | null = null;
  onopen: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closedWith = [code, reason];
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code?: number, reason?: string) {
    this.readyState = 3;
    this.onclose?.(code === undefined ? undefined : { code, reason });
  }
  last() {
    return JSON.parse(this.sent[this.sent.length - 1]) as { id: string; method: string; params?: unknown };
  }
}

const HELLO = { push: "hello", environmentId: "env_x", contract: 3, caps: ["read"] };
const make = (url = "ws://127.0.0.1:4000") =>
  new Transport(url, "local", { socket: (u) => new FakeSocket(u), helloTimeoutMs: 1000 });

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
});
afterEach(() => vi.useRealTimers());

async function opened() {
  const t = make();
  const p = t.open();
  const ws = FakeSocket.instances[FakeSocket.instances.length - 1];
  ws.receive(HELLO);
  const hello = await p;
  return { t, ws, hello };
}

describe("Transport", () => {
  it("opens the URL as given and resolves on the hello frame", async () => {
    const { t, ws, hello } = await opened();
    expect(ws.url).toBe("ws://127.0.0.1:4000");
    expect(hello).toEqual({ environmentId: "env_x", contract: 3, caps: ["read"] });
    expect(t.state).toBe("open");
    expect(t.hello).toBe(hello);
    await expect(t.open()).resolves.toBe(hello);
  });

  it("keeps the host's own name from its hello", async () => {
    const t = make();
    const p = t.open();
    FakeSocket.instances[FakeSocket.instances.length - 1].receive({ ...HELLO, name: "The box" });
    expect(await p).toMatchObject({ name: "The box" });
  });

  it("carries the ticket or cookie route URL untouched", () => {
    const t = make("wss://box.example/ws?ticket=abc");
    void t.open().catch(() => undefined);
    expect(FakeSocket.instances[0].url).toBe("wss://box.example/ws?ticket=abc");
  });

  it("refuses requests before hello and correlates them after, in any order", async () => {
    const t = make();
    void t.open().catch(() => undefined);
    await expect(t.request("catalog.get")).rejects.toThrow("not connected");
    const ws = FakeSocket.instances[0];
    ws.receive(HELLO);
    const a = t.request<string>("catalog.get");
    const b = t.request<string>("doctor.get", { x: 1 });
    const [ra, rb] = ws.sent.map((s) => JSON.parse(s) as { id: string; method: string });
    expect([ra.method, rb.method]).toEqual(["catalog.get", "doctor.get"]);
    expect(t.pendingMethods()).toEqual(["catalog.get", "doctor.get"]);
    ws.receive({ id: rb.id, ok: true, result: "B" });
    ws.receive({ id: ra.id, ok: false, error: "nope" });
    await expect(b).resolves.toBe("B");
    await expect(a).rejects.toThrow("nope");
    expect(t.pendingMethods()).toEqual([]);
  });

  it("an aborted request rejects at once, drops its late answer and tells the host once with request.cancel", async () => {
    const { t, ws } = await opened();
    const stop = new AbortController();
    const asked = t.request("session.search", { query: "a" }, { signal: stop.signal });
    const sent = ws.last();
    stop.abort();
    await expect(asked).rejects.toMatchObject({ name: "AbortError" });
    expect(ws.last()).toMatchObject({ method: "request.cancel", params: { id: sent.id } });
    expect(t.pendingMethods()).toEqual([]);
    const count = ws.sent.length;
    // The host's late answer and its reply to the cancel match nothing pending.
    ws.receive({ id: sent.id, ok: true, result: { hits: [] } });
    ws.receive({ id: ws.last().id, ok: true, result: { cancelled: true } });
    stop.abort();
    expect(ws.sent.length).toBe(count);
    // Already aborted: nothing goes out.
    await expect(t.request("session.search", {}, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(ws.sent.length).toBe(count);
    // Answered first, an abort sends nothing.
    const later = new AbortController();
    const answered = t.request("session.search", {}, { signal: later.signal });
    ws.receive({ id: ws.last().id, ok: true, result: 1 });
    await expect(answered).resolves.toBe(1);
    later.abort();
    expect(ws.sent.length).toBe(count + 1);
  });

  it("a click's lane rides beside the method; a plain request carries none", async () => {
    const { t, ws } = await opened();
    void t.request("session.pause", { sessionId: "s" }, { lane: "ui" });
    expect(ws.last()).toMatchObject({ method: "session.pause", params: { sessionId: "s" }, lane: "ui" });
    void t.request("session.events", { sessionId: "s" });
    expect("lane" in ws.last()).toBe(false);
  });

  it("says a press is out while a ui-lane request waits, and not for a plain one", async () => {
    const { t, ws } = await opened();
    void t.request("session.markRead", { items: [] }).catch(() => undefined);
    expect(t.pressPending()).toBe(false);
    void t.request("session.send", { sessionId: "s" }, { lane: "ui" }).catch(() => undefined);
    expect(t.pressPending()).toBe(true);
    ws.receive({ id: ws.last().id, ok: true, result: null });
    expect(t.pressPending()).toBe(false);
  });

  it("every handled push and answer takes a slot in the frame ring, named for the stall line's cause", async () => {
    const { t, ws } = await opened();
    const ever = (): string | undefined => frameRing.overlapping(-Infinity, Infinity);
    ws.receive({ push: "session-removed", sessionIds: ["s1"] });
    expect(ever()).toBe("push:session-removed");
    void t.request("session.events", { sessionId: "s1" });
    ws.receive({ id: ws.last().id, ok: true, result: [] });
    expect(ever()).toBe("answer:session.events");
    // An answer nobody waits for (a late reply past its deadline) handles nothing.
    ws.receive({ id: "999", ok: true, result: [] });
    expect(ever()).toBe("answer:session.events");
  });

  it("streams pushes but keeps hello to itself", async () => {
    const { t, ws } = await opened();
    const pushes: unknown[] = [];
    t.onPush((p) => pushes.push(p));
    ws.receive({ push: "session-removed", sessionIds: ["s1"] });
    ws.receive(HELLO);
    expect(pushes).toEqual([{ push: "session-removed", sessionIds: ["s1"] }]);
  });

  it("a socket that closes before hello is a network failure", async () => {
    const t = make();
    const p = t.open();
    const reasons: CloseReason[] = [];
    t.onClose((r) => reasons.push(r));
    FakeSocket.instances[0].drop(1006);
    await expect(p).rejects.toThrow("could not connect");
    expect(t.state).toBe("closed");
    expect(t.closeReason).toEqual({ kind: "network", code: 1006, message: "could not connect" });
    expect(reasons).toHaveLength(1);
  });

  it("no hello in time is a protocol failure", async () => {
    const t = make();
    const p = t.open();
    vi.advanceTimersByTime(1000);
    await expect(p).rejects.toThrow("no hello");
    expect(t.closeReason?.kind).toBe("protocol");
    expect(FakeSocket.instances[0].closedWith).toEqual([1000, "protocol"]);
  });

  it("4401 and 4403 mean the credential was refused", async () => {
    const { t, ws } = await opened();
    ws.drop(4401, "key revoked");
    expect(t.closeReason).toEqual({ kind: "unauthorized", code: 4401, message: "key revoked" });
    const u = make();
    void u.open().catch(() => undefined);
    FakeSocket.instances[1].drop(4403);
    expect(u.closeReason?.kind).toBe("unauthorized");
  });

  it("a normal server close is reported as such; anything else after hello is a drop", async () => {
    const a = await opened();
    a.ws.drop(1001, "going away");
    expect(a.t.closeReason).toEqual({ kind: "server", code: 1001, message: "going away" });
    const b = await opened();
    b.ws.drop(1006);
    expect(b.t.closeReason).toEqual({ kind: "network", code: 1006, message: "the socket dropped" });
    const c = await opened();
    c.ws.drop();
    expect(c.t.closeReason).toEqual({ kind: "network", message: "the socket dropped" });
  });

  it("close() is synchronous, rejects what was pending, tells listeners once and ignores the late socket event", async () => {
    const { t, ws } = await opened();
    const pending = t.request("catalog.get");
    const reasons: CloseReason[] = [];
    t.onClose((r) => reasons.push(r));
    t.close({ kind: "replaced", message: "better route" });
    expect(t.state).toBe("closed");
    expect(ws.closedWith).toEqual([1000, "replaced"]);
    await expect(pending).rejects.toThrow("connection closed");
    ws.drop(1006);
    t.close();
    expect(reasons).toEqual([{ kind: "replaced", message: "better route" }]);
    await expect(t.request("x")).rejects.toThrow("not connected");
    await expect(t.open()).rejects.toThrow("better route");
  });

  it("a close listener added after the close hears the reason", async () => {
    const { t, ws } = await opened();
    ws.drop(1006);
    const reasons: CloseReason[] = [];
    t.onClose((r) => reasons.push(r));
    expect(reasons.map((r) => r.kind)).toEqual(["network"]);
  });

  it("rejects a request past its deadline with a TimeoutError, drops it from pending and ignores the late reply", async () => {
    const { t, ws } = await opened();
    const answers: [number, boolean][] = [];
    t.onAnswer((ms, timedOut) => answers.push([ms, timedOut]));
    const late = t.request("session.events", { sessionId: "s1" }, { timeoutMs: 5000 });
    const id = ws.last().id;
    const caught = late.catch((e: unknown) => e);
    vi.advanceTimersByTime(4999);
    expect(t.pendingMethods()).toEqual(["session.events"]);
    vi.advanceTimersByTime(1);
    const error = await caught;
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error).toMatchObject({ method: "session.events", timeoutMs: 5000, message: "session.events timed out after 5 s" });
    expect(t.pendingMethods()).toEqual([]);
    expect(answers).toEqual([[5000, true]]);
    // The answer that comes after the deadline settles nothing and counts nothing.
    ws.receive({ id, ok: true, result: [] });
    expect(answers).toHaveLength(1);
    expect(t.state).toBe("open");
  });

  it("times each answer and clears its deadline", async () => {
    const { t, ws } = await opened();
    const answers: [number, boolean][] = [];
    t.onAnswer((ms, timedOut) => answers.push([ms, timedOut]));
    const p = t.request<string>("catalog.get");
    vi.advanceTimersByTime(9000);
    ws.receive({ id: ws.last().id, ok: true, result: "ok" });
    await expect(p).resolves.toBe("ok");
    vi.advanceTimersByTime(60_000);
    expect(answers).toEqual([[9000, false]]);
  });

  it("gives each class of method its own deadline by default", async () => {
    expect(requestTimeoutMs("session.events")).toBe(30_000);
    expect(requestTimeoutMs("session.send")).toBe(30_000);
    expect(requestTimeoutMs("something.new")).toBe(30_000);
    expect(requestTimeoutMs("search.project")).toBe(120_000);
    expect(requestTimeoutMs("session.search")).toBe(120_000);
    expect(requestTimeoutMs("git.push")).toBe(120_000);
    expect(requestTimeoutMs("github.inbox")).toBe(120_000);
    expect(requestTimeoutMs("doctor.get")).toBe(120_000);
    expect(requestTimeoutMs("doctor.profile", { seconds: 20 })).toBe(25_000);
    expect(requestTimeoutMs("doctor.profile")).toBe(120_000);
    expect(requestTimeoutMs("providers.update")).toBe(31 * 60_000);
    expect(requestTimeoutMs("session.move")).toBe(600_000);
    expect(requestTimeoutMs("project.cloneAll")).toBe(120 * 60_000);
    expect(requestTimeoutMs("project.mergeInto")).toBe(120_000);
    // a wake of the Windows VM is the keeper's to bound: his took 42 s
    expect(requestTimeoutMs("work.winvm.wake")).toBe(660_000);
    const { t } = await opened();
    const p = t.request("git.log").catch((e: unknown) => e);
    vi.advanceTimersByTime(119_999);
    expect(t.pendingMethods()).toEqual(["git.log"]);
    vi.advanceTimersByTime(1);
    expect(await p).toBeInstanceOf(TimeoutError);
  });

  it("a close rejects pending requests with a ConnectionLostError and stops their deadlines", async () => {
    const { t, ws } = await opened();
    const p = t.request("session.events").catch((e: unknown) => e);
    ws.drop(1006);
    const error = await p;
    expect(error).toBeInstanceOf(ConnectionLostError);
    expect((error as Error).message).toBe("connection closed");
    expect(vi.getTimerCount()).toBe(0);
    expect(await t.request("x").catch((e: unknown) => e)).toBeInstanceOf(ConnectionLostError);
  });
});

describe("Transport: the resume its URL asked for", () => {
  const URL_ASK = "wss://box.example/ws?ticket=abc&resumeSession=s1&resumeAfter=12&resumeTs=99";
  const PAGE = { rows: [], moreBefore: false, moreAfter: false, reset: false, subscribed: true };
  async function remote(features: string[] = ["resume.push"], url = URL_ASK) {
    const t = new Transport(url, "remote", { socket: (u) => new FakeSocket(u), helloTimeoutMs: 1000 });
    const p = t.open();
    const ws = FakeSocket.instances[FakeSocket.instances.length - 1];
    ws.receive({ ...HELLO, features });
    await p;
    return { t, ws };
  }

  it("gives the pushed page to the matching resume once, and still hands the push on", async () => {
    const { t, ws } = await remote();
    const pushes: unknown[] = [];
    t.onPush((p) => pushes.push(p));
    const given = t.given("s1", 12);
    expect(given).not.toBeNull();
    ws.receive({ push: "resume", sessionId: "s1", page: PAGE });
    expect(await given).toEqual(PAGE);
    expect(pushes).toEqual([{ push: "resume", sessionId: "s1", page: PAGE }]);
    expect(t.given("s1", 12)).toBeNull();
  });

  it("a page pushed before the resume asks is kept for it", async () => {
    const { t, ws } = await remote();
    ws.receive({ push: "resume", sessionId: "s1", page: PAGE });
    expect(await t.given("s1", 12)).toEqual(PAGE);
  });

  it("nothing to wait for: another thread or cursor, a host without resume.push, a local socket, no ask on the URL", async () => {
    expect((await remote()).t.given("s2", 12)).toBeNull();
    expect((await remote()).t.given("s1", 11)).toBeNull();
    expect((await remote([])).t.given("s1", 12)).toBeNull();
    expect((await remote(["resume.push"], "wss://box.example/ws?ticket=abc")).t.given("s1", 12)).toBeNull();
    const local = new Transport(URL_ASK, "local", { socket: (u) => new FakeSocket(u), helloTimeoutMs: 1000 });
    expect(local.given("s1", 12)).toBeNull();
  });

  it("a refusal, a close or the wait running out gives null, and the caller asks as before", async () => {
    const refused = await remote();
    const a = refused.t.given("s1", 12);
    refused.ws.receive({ push: "resume", sessionId: "s1", refused: "no read" });
    expect(await a).toBeNull();

    const closed = await remote();
    const b = closed.t.given("s1", 12);
    closed.ws.drop(1006);
    expect(await b).toBeNull();

    const slow = await remote();
    const c = slow.t.given("s1", 12, 500);
    vi.advanceTimersByTime(500);
    expect(await c).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the window's word on its own computer's socket", () => {
  afterEach(() => setWindowProof("", null));
  const helloOn = async (url: string) => {
    const t = make(url);
    const p = t.open();
    const ws = FakeSocket.instances[FakeSocket.instances.length - 1];
    expect(ws.sent).toEqual([]);
    ws.receive(HELLO);
    await p;
    return ws;
  };

  it("says the secret after the hello on that address alone, and on each new socket", async () => {
    setWindowProof("ws://127.0.0.1:4000", "s3cret");
    expect((await helloOn("ws://127.0.0.1:4000")).sent).toEqual(["#window s3cret"]);
    // A reconnect is a new socket: it says it again.
    expect((await helloOn("ws://127.0.0.1:4000")).sent).toEqual(["#window s3cret"]);
    // No other host hears it: another port, another computer, a URL that only starts the same.
    for (const url of ["ws://127.0.0.1:4001", "wss://box.example/ws?ticket=abc", "ws://127.0.0.1:4000/?thread=t1", "ws://127.0.0.1:40000"])
      expect((await helloOn(url)).sent, url).toEqual([]);
  });

  it("says nothing when the main process gave no secret", async () => {
    setWindowProof("ws://127.0.0.1:4000", null);
    expect((await helloOn("ws://127.0.0.1:4000")).sent).toEqual([]);
  });
});
