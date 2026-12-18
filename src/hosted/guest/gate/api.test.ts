import { describe, expect, it } from "vitest";
import { CODE_HANDLE, CODE_MS } from "@shared/work/guestCode";
import { STARTING_EVERY_MS, STARTING_FOR_MS } from "../session";
import { askedKey, askedOf, gateApi, newHandle, WORDS } from "./api";

const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
const host = (say: (path: string, body: Record<string, unknown>) => Response) => {
  const asks: { path: string; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const ask = { path: new URL(url).pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    asks.push(ask);
    return say(ask.path, ask.body);
  }) as typeof fetch;
  return { asks, fetchFn };
};
const link = { id: "L1", secret: "s" };

describe("the gate's three calls", () => {
  it("each carries the link's secret, to its own address, with what the contract names", async () => {
    const { asks, fetchFn } = host((path) => (path.endsWith("/state") ? answer(200, { code: "live" }) : path.endsWith("/check") ? answer(200, { state: "ok", pass: "p" }) : answer(200, { state: "sent" })));
    const api = gateApi(link, "http://h", fetchFn);
    expect(await api.ask({ email: "dana@purdue.edu", name: "Dana Lee", handle: "h1", website: "" })).toEqual({ ok: true, value: { state: "sent" } });
    expect(await api.check({ email: "dana@purdue.edu", code: "418203", handle: "h1" })).toEqual({ ok: true, value: { state: "ok", pass: "p" } });
    expect(await api.check({ email: "dana@purdue.edu", code: "418203", handle: "h1", name: "Dana L" })).toMatchObject({ ok: true });
    expect(await api.state("h1")).toEqual({ ok: true, value: { code: "live" } });
    expect(asks).toEqual([
      { path: "/g/L1/who/code", body: { secret: "s", email: "dana@purdue.edu", name: "Dana Lee", handle: "h1", website: "" } },
      { path: "/g/L1/who/code/check", body: { secret: "s", email: "dana@purdue.edu", code: "418203", handle: "h1" } },
      { path: "/g/L1/who/code/check", body: { secret: "s", email: "dana@purdue.edu", code: "418203", handle: "h1", name: "Dana L" } },
      { path: "/g/L1/who/code/state", body: { secret: "s", handle: "h1" } },
    ]);
  });

  it("a link that is over, a removed person, a caller past its limit and a host out of reach are each told apart", async () => {
    const ask = (res: Response | Error) => gateApi(link, "http://h", (async () => (res instanceof Error ? Promise.reject(res) : res)) as typeof fetch).state("h1");
    expect(await ask(answer(403, { error: "gone" }))).toMatchObject({ ok: false, why: "gone" });
    expect(await ask(answer(403, { error: "removed" }))).toMatchObject({ ok: false, why: "removed" });
    expect(await ask(answer(429, { error: "Too many codes from here. Try again in an hour." }))).toEqual({ ok: false, why: "busy", words: "Too many codes from here. Try again in an hour." });
    expect(await ask(answer(429, {}))).toEqual({ ok: false, why: "busy", words: WORDS.busy });
    expect(await ask(answer(500, {}))).toEqual({ ok: false, why: "down", words: WORDS.down });
    expect(await ask(new Error("offline"))).toEqual({ ok: false, why: "down", words: WORDS.down });
    // An answer that is none of the contract's is not read as one.
    expect(await ask(answer(200, { hello: 1 }))).toMatchObject({ ok: false, why: "down" });
  });

  it("a host that is starting is asked again every two seconds, and is out of reach after two minutes: a start is never an end", async () => {
    let clock = 0;
    let n = 0;
    const slept: number[] = [];
    const o = { now: () => clock, sleep: async (ms: number) => void (slept.push(ms), (clock += ms)) };
    const up = gateApi(link, "http://h", (async () => (++n < 3 ? answer(503, { error: "starting" }) : answer(200, { state: "sent" }))) as typeof fetch, o);
    expect(await up.ask({ email: "a@b.co", name: "A", handle: "h", website: "" })).toEqual({ ok: true, value: { state: "sent" } });
    expect(slept).toEqual([STARTING_EVERY_MS, STARTING_EVERY_MS]);
    clock = 0;
    n = 0;
    const never = gateApi(link, "http://h", (async () => (n++, answer(503, { error: "starting" }))) as typeof fetch, o);
    expect(await never.state("h")).toMatchObject({ ok: false, why: "down" });
    expect(n).toBe(STARTING_FOR_MS / STARTING_EVERY_MS + 1);
  });

  it("an ask or a check the host may have done is never sent twice: only a host that says it is starting is asked again", async () => {
    let n = 0;
    const slept: number[] = [];
    const late = gateApi(link, "http://h", (async () => (n++, answer(504, { error: "This page cannot be reached right now." }))) as typeof fetch, { now: () => 0, sleep: async (ms: number) => void slept.push(ms) });
    expect(await late.ask({ email: "a@b.co", name: "A", handle: "h", website: "" })).toEqual({ ok: false, why: "down", words: WORDS.down });
    expect(await late.check({ email: "a@b.co", code: "418203", handle: "h" })).toEqual({ ok: false, why: "down", words: WORDS.down });
    expect(n).toBe(2);
    expect(slept).toEqual([]);
  });
});

describe("what the page keeps while a code is out", () => {
  it("is a handle of 32 random bytes as the host reads one, new at each ask", () => {
    const a = newHandle();
    expect(a).toMatch(CODE_HANDLE);
    expect(a).toHaveLength(43);
    expect(newHandle()).not.toBe(a);
    expect(newHandle((b) => b.fill(255))).toBe("_".repeat(42) + "8");
  });

  it("is the ask under the link's own name, read back while its code can still be typed and as nothing after", () => {
    expect(askedKey("L1")).toBe("tc-guest-code:L1");
    let v: string | null = null;
    const kept = { get: () => v, set: (next: string | null) => void (v = next) };
    expect(askedOf(kept)).toBeNull();
    const asked = { handle: newHandle(), email: "dana@purdue.edu", name: "Dana Lee", at: 1_000 };
    kept.set(JSON.stringify(asked));
    expect(askedOf(kept, 1_000 + CODE_MS - 1)).toEqual(asked);
    expect(askedOf(kept, 1_000 + CODE_MS)).toBeNull();
    kept.set(JSON.stringify({ ...asked, handle: "short" }));
    expect(askedOf(kept, 2_000)).toBeNull();
    kept.set("not json");
    expect(askedOf(kept, 2_000)).toBeNull();
  });
});

describe("the gate's sign-in calls", () => {
  it("start names the way and answers where to go; finish sends the state and the provider's code, or a held proof's ticket and a name", async () => {
    const { asks, fetchFn } = host((path, body) => (path.endsWith("/start") ? answer(200, { url: "https://accounts.google.com/o/oauth2/v2/auth?state=S", state: "S" }) : answer(200, body.ticket ? { state: "ok", pass: "p" } : { state: "name", ticket: "T" })));
    const api = gateApi(link, "http://h", fetchFn);
    expect(await api.start!("google")).toEqual({ ok: true, value: { url: "https://accounts.google.com/o/oauth2/v2/auth?state=S", state: "S" } });
    expect(await api.finish!({ state: "S", code: "4/abc" })).toEqual({ ok: true, value: { state: "name", ticket: "T" } });
    expect(await api.finish!({ ticket: "T", name: "Dana Lee" })).toEqual({ ok: true, value: { state: "ok", pass: "p" } });
    expect(asks).toEqual([
      { path: "/g/L1/who/start", body: { secret: "s", way: "google" } },
      { path: "/g/L1/who/finish", body: { secret: "s", state: "S", code: "4/abc" } },
      { path: "/g/L1/who/finish", body: { secret: "s", ticket: "T", name: "Dana Lee" } },
    ]);
  });

  it("a start that names no address sends nobody anywhere, and a way turned off is said in the host's words", async () => {
    const start = (res: Response) => gateApi(link, "http://h", (async () => res) as typeof fetch).start!("microsoft");
    for (const url of ["javascript:alert(1)", "/g/L1", "http://accounts.google.com/o/oauth2/v2/auth", "", 7, undefined]) expect(await start(answer(200, { url, state: "S" })), String(url)).toEqual({ ok: false, why: "down", words: WORDS.down });
    expect(await start(answer(409, { error: "That way of signing in is off." }))).toEqual({ ok: false, why: "busy", words: "That way of signing in is off." });
    expect(await start(answer(403, { error: "gone" }))).toMatchObject({ ok: false, why: "gone" });
    expect(await start(answer(429, { error: "Too many sign-ins started from here. Try again in a few minutes." }))).toMatchObject({ ok: false, why: "busy" });
  });
});
