import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnvLink, RETRY_BACKOFF_MS, retryDelay } from "./link";
import { openStamps } from "../openStamps";
import { ConnectionLostError, TimeoutError, type Transport } from "./transport";

/** A transport the test answers by hand; the link only sees its surface. */
class Scripted {
  state: "open" | "closed" = "open";
  profile = "local" as const;
  calls: { method: string; options: unknown; resolve: (v: unknown) => void; reject: (e: Error) => void }[] = [];
  private answers = new Set<(ms: number, timedOut: boolean, timeoutMs: number) => void>();
  private closes = new Set<() => void>();
  request(method: string, _params?: unknown, options?: unknown): Promise<unknown> {
    if (this.state !== "open") return Promise.reject(new ConnectionLostError("not connected"));
    return new Promise((resolve, reject) => this.calls.push({ method, options, resolve, reject }));
  }
  onPush(): () => void {
    return () => undefined;
  }
  onAnswer(l: (ms: number, timedOut: boolean, timeoutMs: number) => void): () => void {
    this.answers.add(l);
    return () => this.answers.delete(l);
  }
  onClose(l: () => void): () => void {
    this.closes.add(l);
    return () => this.closes.delete(l);
  }
  answer(ms: number, timedOut = false, timeoutMs = 30_000): void {
    for (const l of this.answers) l(ms, timedOut, timeoutMs);
  }
  drop(): void {
    this.state = "closed";
    for (const c of this.calls) c.reject(new ConnectionLostError("connection closed"));
    this.calls = [];
    for (const l of this.closes) l();
  }
  asTransport(): Transport {
    return this as unknown as Transport;
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("EnvLink", () => {
  it("backs off 1, 2, 4, 8 then 15 s", () => {
    expect(RETRY_BACKOFF_MS).toEqual([1000, 2000, 4000, 8000, 15000]);
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000, 15000]);
  });

  it("calls a first open listener ahead of the others, whenever it was added", () => {
    const link = new EnvLink("box-first", "remote");
    const order: string[] = [];
    link.onOpen(() => order.push("plain"));
    const off = link.onOpen(() => order.push("first"), { first: true });
    link.setSession(new Scripted().asTransport());
    expect(order).toEqual(["first", "plain"]);
    off();
    link.setSession(new Scripted().asTransport());
    expect(order).toEqual(["first", "plain", "plain"]);
  });

  it("counts each socket it is given for the open's clock: a second one is a reconnect", () => {
    const link = new EnvLink("box-count", "remote");
    expect(openStamps.linkOpens("box-count")).toBe(0);
    const first = new Scripted();
    link.setSession(first.asTransport());
    link.setSession(first.asTransport());
    first.drop();
    link.setSession(null);
    link.setSession(new Scripted().asTransport());
    expect(openStamps.linkOpens("box-count")).toBe(2);
  });

  it("asks a safe read again on a new socket after the old one dropped", async () => {
    const link = new EnvLink("box", "remote");
    const first = new Scripted();
    link.setSession(first.asTransport());
    const read = link.request<string>("session.events", { sessionId: "s1" });
    expect(first.calls.map((c) => c.method)).toEqual(["session.events"]);
    first.drop();
    await settle();
    // Down: the first retry finds no socket and waits its turn.
    await vi.advanceTimersByTimeAsync(1000);
    const second = new Scripted();
    link.setSession(second.asTransport());
    await settle();
    expect(second.calls.map((c) => c.method)).toEqual(["session.events"]);
    second.calls[0].resolve("rows");
    await expect(read).resolves.toBe("rows");
  });

  it("asks a safe read again after a timeout, on the same socket", async () => {
    const link = new EnvLink("box", "remote");
    const t = new Scripted();
    link.setSession(t.asTransport());
    const read = link.request<string>("notes.get", { sessionId: "s1" });
    t.calls[0].reject(new TimeoutError("notes.get", 30_000));
    await settle();
    expect(t.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.calls).toHaveLength(2);
    t.calls[1].resolve("notes");
    await expect(read).resolves.toBe("notes");
  });

  it("never replays a write, never retries the host's own refusal, and gives up after the backoff", async () => {
    const link = new EnvLink("box", "remote");
    const t = new Scripted();
    link.setSession(t.asTransport());
    const write = link.request("session.send", { sessionId: "s1", text: "hi" }).catch((e: unknown) => e);
    t.calls[0].reject(new TimeoutError("session.send", 30_000));
    expect(await write).toBeInstanceOf(TimeoutError);
    const refused = link.request("session.events", {}).catch((e: unknown) => e);
    t.calls[1].reject(new Error("unknown session"));
    expect(((await refused) as Error).message).toBe("unknown session");
    expect(t.calls).toHaveLength(2);

    t.drop();
    const down = link.request("fs.read", { path: "/x" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 8000 + 15000);
    expect(await down).toBeInstanceOf(ConnectionLostError);
  });

  it("retries safe reads that fail with a relay linkDown error, waking when the replacement socket opens", async () => {
    const link = new EnvLink("env_mini", "remote");
    const first = new Scripted();
    link.setSession(first.asTransport());
    const read = link.request<string>("session.events", { sessionId: "s1" });
    first.calls[0].reject(new Error("linkDown: Mini went offline 1 s ago"));
    await settle();
    const second = new Scripted();
    link.setSession(second.asTransport());
    await settle();
    expect(second.calls.map((c) => c.method)).toEqual(["session.events"]);
    second.calls[0].resolve("rows");
    await expect(read).resolves.toBe("rows");
    // A plain host refusal (e.g. asleep Mac) is still not retried.
    const asleep = link.request("session.events", { sessionId: "s2" }).catch((e: unknown) => e);
    second.calls[1].reject(new Error("unavailable: the Mac is asleep"));
    expect(((await asleep) as Error).message).toBe("unavailable: the Mac is asleep");
    expect(second.calls).toHaveLength(2);
  });

  it("refuses itself a method the box said a relayed lane does not carry, until a new build is behind it", async () => {
    const link = new EnvLink("env_mini", "remote");
    const t = new Scripted();
    link.setSession(t.asTransport());
    const first = link.request("away.get", {}).catch((e: unknown) => e);
    t.calls[0].reject(new Error("forbidden: away.get does not relay to another host"));
    expect(((await first) as Error).message).toBe("forbidden: away.get does not relay to another host");
    // Asked again (each open, each Away read): the same words, and no frame.
    const again = link.request("away.get", {}).catch((e: unknown) => e);
    expect(((await again) as Error).message).toBe("forbidden: away.get does not relay to another host");
    expect(t.calls).toHaveLength(1);
    // Another refusal is the host's own word for that call alone.
    const other = link.request("fs.read", {}).catch((e: unknown) => e);
    t.calls[1].reject(new Error("forbidden: not yours"));
    await other;
    void link.request("fs.read", {}).catch(() => undefined);
    expect(t.calls).toHaveLength(3);
    link.forgetUnrelayed();
    void link.request("away.get", {}).catch(() => undefined);
    expect(t.calls.map((c) => c.method)).toEqual(["away.get", "fs.read", "fs.read", "away.get"]);
  });

  it("a caller may turn the retry off", async () => {
    const link = new EnvLink("box", "remote");
    const t = new Scripted();
    link.setSession(t.asTransport());
    const read = link.request("session.events", {}, { retry: false }).catch((e: unknown) => e);
    t.drop();
    expect(await read).toBeInstanceOf(ConnectionLostError);
  });

  it("is slow after a late answer or a timeout until the next quick answer", () => {
    const link = new EnvLink("box", "remote");
    const t = new Scripted();
    link.setSession(t.asTransport());
    let heard = 0;
    link.onHealth(() => heard++);
    t.answer(200);
    expect(link.health).toEqual({ slowSince: null, lastAnswerMs: 200 });
    vi.setSystemTime(50_000);
    t.answer(12_000);
    expect(link.health).toEqual({ slowSince: 50_000, lastAnswerMs: 12_000 });
    vi.setSystemTime(60_000);
    t.answer(30_000, true);
    expect(link.health.slowSince).toBe(50_000);
    t.answer(150);
    expect(link.health).toEqual({ slowSince: null, lastAnswerMs: 150 });
    expect(heard).toBe(2);
    // A push or a search may take long on a healthy host: its late answer counts for nothing.
    t.answer(60_000, false, 120_000);
    t.answer(120_000, true, 120_000);
    expect(link.health).toEqual({ slowSince: null, lastAnswerMs: 150 });
    expect(heard).toBe(2);
  });
});

it("opts only enabled messages on a supporting host into quiet Away prompts", async () => {
  for (const [feature, on] of [[true, false], [false, true], [true, true]]) {
    const link = new EnvLink("box", "remote", on || undefined);
    const session = new Scripted();
    const transport = session.asTransport();
    const ask = vi.spyOn(session, "request").mockResolvedValue(null);
    transport.hello = { features: feature ? ["away.history"] : [] } as unknown as typeof transport.hello;
    link.setSession(transport);
    try {
      for (const method of ["session.create", "session.send", "queue.add", "session.events"]) {
        await link.request(method, { sessionId: "a" });
        expect(ask.mock.calls.at(-1)?.[1]).toEqual({ sessionId: "a", ...(feature && (on || method !== "session.create") && method !== "session.events" && { quietAway: on }) });
      }
    } finally {
      link.setSession(null);
    }
  }
});

it("aborts a retrying safe read immediately during backoff when its AbortSignal fires", async () => {
  const link = new EnvLink("box", "remote");
  const session = new Scripted();
  link.setSession(session.asTransport());
  const ctrl = new AbortController();
  const pending = link.request("session.events", { sessionId: "s1" }, { signal: ctrl.signal });
  await settle();
  expect(session.calls).toHaveLength(1);
  // First attempt fails with a retryable relay linkDown error, entering the 1 s backoff sleep.
  session.calls[0].reject(new Error("linkDown: peer went away"));
  await vi.advanceTimersByTimeAsync(100);
  expect(session.calls).toHaveLength(1);
  // Abort during the backoff sleep: rejects immediately with AbortError and never sends a second ask.
  ctrl.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(session.calls).toHaveLength(1);
});
