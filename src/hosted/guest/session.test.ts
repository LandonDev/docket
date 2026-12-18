import { describe, expect, it } from "vitest";
import { SIGNIN_MS } from "@shared/work/guestSignin";
import { commentsOnPage, endWords, onPassElsewhere, OpenFailed, openWhenUp, passKey, removedWords, Session, signinArrival, signinKey, stashSignin, STARTING_EVERY_MS, STARTING_FOR_MS, type Area, type Opened } from "./session";

describe("the hosted page's own Comment action", () => {
  it("shows for a guest who may comment or edit, and never for a viewer", () => {
    expect(commentsOnPage("guest", "comment")).toBe(true);
    expect(commentsOnPage("guest", "edit")).toBe(true);
    expect(commentsOnPage("guest", "view")).toBe(false);
  });

  it("does not show for the owner: his comments are made in TempCode, and the page would send none of his words", () => {
    expect(commentsOnPage("owner", "edit")).toBe(false);
    expect(commentsOnPage("owner", "comment")).toBe(false);
  });
});

const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
const store = () => {
  let v: string | null = null;
  return { get: () => v, set: (next: string | null) => void (v = next) };
};

describe("a host that is starting", () => {
  it("answers 503, which the page reads as starting: never as gone, never as down", async () => {
    const session = new Session({ kind: "guest", id: "L1", secret: "s" }, "http://h", store(), async () => answer(503, { error: "starting" }));
    await expect(session.refresh()).rejects.toMatchObject({ why: "starting" });
    const gone = new Session({ kind: "guest", id: "L1", secret: "s" }, "http://h", store(), async () => answer(403, { error: "gone" }));
    await expect(gone.refresh()).rejects.toMatchObject({ why: "gone" });
  });

  it("is asked again every two seconds, and opens as soon as the host can say the link stands", async () => {
    let asked = 0;
    const slept: number[] = [];
    const opened = await openWhenUp(async () => (++asked < 4 ? Promise.reject(new OpenFailed("starting")) : ({ title: "Run of show" } as Opened)), { sleep: async (ms) => void slept.push(ms) });
    expect(opened.title).toBe("Run of show");
    expect(asked).toBe(4);
    expect(slept).toEqual([STARTING_EVERY_MS, STARTING_EVERY_MS, STARTING_EVERY_MS]);
  });

  it("after two minutes of starting the page cannot be reached; a link that is gone, or a busy host, is said at once", async () => {
    let clock = 0;
    let asked = 0;
    const waiting = openWhenUp(async () => (asked++, Promise.reject(new OpenFailed("starting"))), { now: () => clock, sleep: async (ms) => void (clock += ms) });
    await expect(waiting).rejects.toMatchObject({ why: "down" });
    expect(asked).toBe(STARTING_FOR_MS / STARTING_EVERY_MS + 1);
    for (const why of ["gone", "busy", "down"] as const) {
      let once = 0;
      await expect(openWhenUp(async () => (once++, Promise.reject(new OpenFailed(why))), { sleep: async () => {} })).rejects.toMatchObject({ why });
      expect(once).toBe(1);
    }
  });
});

describe("what the page keeps of a link between visits", () => {
  const opened = { kind: "doc", role: "edit", title: "Run of show", name: "Dana Lee", owner: "Landon Hale", expiresAt: Date.UTC(2026, 11, 18, 18), token: "t", tokenExp: 0, me: "guest:L1", doc: "kdocrun" };

  it("is when it ends, whose it is, the document it opened and what its page draws while it opens, written when it opens; a project's item and the owner's page write none", async () => {
    const memory = store();
    const session = new Session({ kind: "guest", id: "L1", secret: "s" }, "http://h", store(), async () => answer(200, opened), null, memory);
    expect(session.remembered()).toBeNull();
    await session.refresh();
    expect(session.remembered()).toEqual({ until: opened.expiresAt, owner: "Landon Hale", doc: "kdocrun", kind: "doc", role: "edit" });
    const before = memory.get();
    await session.child({ table: "docs", id: "kother" }).refresh();
    expect(memory.get()).toBe(before);
    const own = store();
    await new Session({ kind: "owner", ticket: "t" }, "http://h", store(), async () => answer(200, { ...opened, renew: "r" }), null, own).refresh();
    expect(own.get()).toBeNull();
    // Something else under the key reads as nothing kept.
    memory.set("not json");
    expect(session.remembered()).toBeNull();
  });

  it("lets a link past its end say so, with the day and whose it was; any other link that opens nothing says only that", () => {
    const day = new Date(opened.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(endWords({ until: opened.expiresAt, owner: "Landon Hale" }, opened.expiresAt + 1)).toEqual({ title: `This link ended ${day}`, detail: "Ask Landon Hale for a new one if you still need it." });
    expect(endWords({ until: opened.expiresAt }, opened.expiresAt + 1).detail).toBe("Ask the person who sent it for a new one if you still need it.");
    // Revoked, or a new address, before its end: nothing says which, on purpose.
    const plain = { title: "This link no longer opens anything", detail: "Ask the person who sent it if you still need it." };
    expect(endWords({ until: opened.expiresAt, owner: "Landon Hale" }, opened.expiresAt - 1)).toEqual(plain);
    expect(endWords(null)).toEqual(plain);
  });
});

describe("a link that asks who its guest is", () => {
  const link = { kind: "guest", id: "L1", secret: "s" } as const;
  const who = { error: "who", gate: { kind: "domain", domains: ["purdue.edu"] }, ways: ["code"], owner: "Landon Hale" };
  const person = { kind: "doc", role: "edit", title: "Run of show", name: "Dana Lee", owner: "Landon Hale", expiresAt: Date.UTC(2026, 11, 18, 18), token: "t", tokenExp: 0, me: "guest:L1.p7", doc: "kdocrun" };
  /** The host: every ask's path and body, answered by `say`. */
  const host = (say: (path: string, body: Record<string, unknown>) => Response) => {
    const asks: { path: string; body: Record<string, unknown> }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      const ask = { path: new URL(url).pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      asks.push(ask);
      return say(ask.path, ask.body);
    }) as typeof fetch;
    return { asks, fetchFn };
  };
  const kept = (v: string | null = null) => {
    const s = store();
    s.set(v);
    return s;
  };

  it("the pass is sent with the secret on the open and on a project's item; a link with no pass sends the secret alone", async () => {
    const { asks, fetchFn } = host(() => answer(200, person));
    const session = new Session(link, "http://h", store(), fetchFn, null, null, kept("pass-1"));
    await session.refresh();
    await session.child({ table: "sheets", id: "kbudget" }).refresh();
    expect(asks).toEqual([
      { path: "/g/L1/open", body: { secret: "s", pass: "pass-1" } },
      { path: "/g/L1/item", body: { secret: "s", pass: "pass-1", table: "sheets", id: "kbudget" } },
    ]);
    const plain = host(() => answer(200, person));
    await new Session(link, "http://h", store(), plain.fetchFn, null, null, kept()).refresh();
    await new Session(link, "http://h", store(), plain.fetchFn).refresh();
    expect(plain.asks.map((a) => a.body)).toEqual([{ secret: "s" }, { secret: "s" }]);
  });

  it("renewal sends the pass: a token with under two minutes left is asked for again with it", async () => {
    const { asks, fetchFn } = host(() => answer(200, { ...person, tokenExp: Date.now() + 60_000 }));
    const session = new Session(link, "http://h", store(), fetchFn, null, null, kept("pass-1"));
    await session.open();
    await session.token();
    expect(asks).toHaveLength(2);
    expect(asks[1]).toEqual({ path: "/g/L1/open", body: { secret: "s", pass: "pass-1" } });
  });

  it("401 who is the gate, never an end: it carries the rule's kind, the ways in and his name, and the page is told whichever part asked", async () => {
    const pass = kept("ended-pass");
    const memory = store();
    const session = new Session(link, "http://h", store(), host(() => answer(401, who)).fetchFn, null, memory, pass);
    const told: OpenFailed[] = [];
    session.onRefused = (err) => told.push(err);
    await expect(session.refresh()).rejects.toMatchObject({ why: "who", who: { gate: { kind: "domain", domains: ["purdue.edu"] }, ways: ["code"], owner: "Landon Hale" } });
    // A pass that ended is not this link's end: it stays until a new one takes its place, and nothing is remembered of an item.
    expect(pass.get()).toBe("ended-pass");
    expect(memory.get()).toBeNull();
    await expect(session.child({ table: "docs", id: "kdocrun" }).refresh()).rejects.toMatchObject({ why: "who" });
    expect(told.map((e) => e.why)).toEqual(["who", "who"]);
    // It is not one of the failures the page waits out or says as out of reach.
    await expect(openWhenUp(() => session.refresh(), { sleep: async () => {} })).rejects.toMatchObject({ why: "who" });
    // A named rule's answer names no address and no domain.
    const named = new Session(link, "http://h", store(), host(() => answer(401, { error: "who", gate: { kind: "emails" }, ways: [], owner: "Landon Hale" })).fetchFn);
    await expect(named.refresh()).rejects.toMatchObject({ who: { gate: { kind: "emails" }, ways: [] } });
  });

  it("removed wipes the pass and is said in its own words; a link that is gone wipes it too", async () => {
    const pass = kept("pass-1");
    const session = new Session(link, "http://h", store(), host(() => answer(403, { error: "removed" })).fetchFn, null, null, pass);
    const told: string[] = [];
    session.onRefused = (err) => told.push(err.why);
    await expect(session.refresh()).rejects.toMatchObject({ why: "removed" });
    expect(pass.get()).toBeNull();
    expect(told).toEqual(["removed"]);
    expect(removedWords("Landon Hale")).toEqual({ title: "You no longer have access to this", detail: "Ask Landon Hale if you still need it." });
    expect(removedWords().detail).toBe("Ask the person who sent it if you still need it.");

    const other = kept("pass-2");
    const gone = new Session(link, "http://h", store(), host(() => answer(403, { error: "gone" })).fetchFn, null, null, other);
    gone.onRefused = (err) => told.push(err.why);
    await expect(gone.refresh()).rejects.toMatchObject({ why: "gone" });
    expect(other.get()).toBeNull();
    expect(told).toEqual(["removed"]);
    // A project's item that is gone says nothing of the link: the pass stays.
    const item = kept("pass-3");
    await expect(new Session(link, "http://h", store(), host(() => answer(403, { error: "gone" })).fetchFn, null, null, item).child({ table: "docs", id: "k" }).refresh()).rejects.toMatchObject({ why: "gone" });
    expect(item.get()).toBe("pass-3");
  });

  it("an open that came is forgotten once the link asks who again: the next ask goes to the host", async () => {
    let gated = false;
    const { asks, fetchFn } = host(() => (gated ? answer(401, who) : answer(200, { ...person, tokenExp: Date.now() + 3_600_000 })));
    const session = new Session(link, "http://h", store(), fetchFn, null, null, kept("pass-1"));
    await session.open();
    gated = true;
    await expect(session.refresh()).rejects.toMatchObject({ why: "who" });
    await expect(session.open()).rejects.toMatchObject({ why: "who" });
    expect(asks).toHaveLength(3);
  });

  it("a second tab takes the first tab's pass", async () => {
    // One browser: both tabs read the one pass; a `storage` event reaches the tab that did not write it.
    const pass = kept();
    const tabs = new EventTarget();
    const { asks, fetchFn } = host((_, body) => (body.pass === "pass-1" ? answer(200, person) : answer(401, who)));
    const second = new Session(link, "http://h", store(), fetchFn, null, null, pass);
    await expect(second.refresh()).rejects.toMatchObject({ why: "who" });
    let opened: Opened | null = null;
    const opening: Promise<void>[] = [];
    const stop = onPassElsewhere("L1", () => void opening.push(second.refresh().then((o) => void (opened = o))), tabs);
    const write = (key: string, newValue: string | null) => tabs.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    // Another link's pass, and a pass taken away, open nothing.
    write(passKey("L2"), "pass-9");
    write(passKey("L1"), null);
    expect(opening).toHaveLength(0);
    // The first tab's code was right: it keeps the pass, and this tab opens with it.
    pass.set("pass-1");
    write(passKey("L1"), "pass-1");
    await Promise.all(opening);
    expect(opened).toMatchObject({ me: "guest:L1.p7", name: "Dana Lee" });
    expect(asks.at(-1)?.body).toEqual({ secret: "s", pass: "pass-1" });
    stop();
    write(passKey("L1"), "pass-1");
    expect(opening).toHaveLength(1);
  });
});

describe("a sign-in somewhere else and back", () => {
  const STATE = "s".repeat(43);
  const SECRET = "k".repeat(43);
  /** A tab's session storage. */
  const tab = (): Area & { all: Map<string, string> } => {
    const all = new Map<string, string>();
    return {
      all,
      getItem: (k) => all.get(k) ?? null,
      setItem: (k, v) => void all.set(k, v),
      removeItem: (k) => void all.delete(k),
      get length() {
        return all.size;
      },
      key: (i) => [...all.keys()][i] ?? null,
    };
  };
  const callback = (query: string) => ({ pathname: "/g/auth/callback", search: query });

  it("stashes the link, its secret and the address's fragment in this tab under the sign-in's state, and restores them once", () => {
    const area = tab();
    expect(stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000)).toBe(true);
    expect([...area.all.keys()]).toEqual([signinKey(STATE)]);
    expect(signinKey(STATE)).toBe(`tc-guest-signin:${STATE}`);
    const back = signinArrival(callback(`?state=${STATE}&code=4%2Fabc`), area, 2_000);
    expect(back).toEqual({ kind: "back", id: "L1", secret: SECRET, address: `/g/L1#k=${SECRET}`, state: STATE, code: "4/abc" });
    // Spent in this browser too: the same address loaded again, or reloaded, finds nothing.
    expect(area.all.size).toBe(0);
    expect(signinArrival(callback(`?state=${STATE}&code=4%2Fabc`), area, 2_000)).toEqual({ kind: "lost" });
  });

  it("a callback with no stash is refused", () => {
    // Opened in another browser or tab, or fed to someone else: nothing is kept there for the state.
    expect(signinArrival(callback(`?state=${STATE}&code=abc`), tab())).toEqual({ kind: "lost" });
    // A browser that keeps nothing, a state of no shape, none at all.
    expect(signinArrival(callback(`?state=${STATE}&code=abc`), null)).toEqual({ kind: "lost" });
    const area = tab();
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`);
    expect(signinArrival(callback("?state=short&code=abc"), area)).toEqual({ kind: "lost" });
    expect(signinArrival(callback("?code=abc"), area)).toEqual({ kind: "lost" });
    // Another state's stash is not this one's.
    expect(signinArrival(callback(`?state=${"t".repeat(43)}&code=abc`), area)).toEqual({ kind: "lost" });
    expect(area.all.size).toBe(1);
    // What is kept is not a stash.
    for (const junk of ["not json", "null", JSON.stringify({ id: "../../x", secret: SECRET, at: Date.now() }), JSON.stringify({ id: "L1", at: Date.now() }), JSON.stringify({ id: "L1", secret: SECRET })]) {
      area.setItem(signinKey(STATE), junk);
      expect(signinArrival(callback(`?state=${STATE}&code=abc`), area), junk).toEqual({ kind: "lost" });
    }
  });

  it("a guest who took more than ten minutes at the provider is back at their link's gate with no code, never told the sign-in was started elsewhere", () => {
    const area = tab();
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000);
    // The same tab, the stash found: too late for the host to take the code, so none is carried.
    expect(signinArrival(callback(`?state=${STATE}&code=abc`), area, 1_000 + SIGNIN_MS)).toEqual({ kind: "back", id: "L1", secret: SECRET, address: `/g/L1#k=${SECRET}`, state: STATE, code: null });
    // Spent all the same.
    expect(area.all.size).toBe(0);
    // A moment inside the ten minutes carries the code.
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000);
    expect(signinArrival(callback(`?state=${STATE}&code=abc`), area, 1_000 + SIGNIN_MS - 1)).toMatchObject({ kind: "back", code: "abc" });
  });

  it("a new stash sweeps away the stashes of sign-ins that never came back", () => {
    const area = tab();
    area.setItem("tc-guest-pass:L1", "a pass of the link's own");
    stashSignin(area, "a".repeat(43), { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000);
    stashSignin(area, "b".repeat(43), { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000 + SIGNIN_MS - 1);
    area.setItem(signinKey("c".repeat(43)), "not json");
    expect(area.all.size).toBe(4);
    // Ten minutes after the first: it and the one that is no stash go; the one still inside its time, and what is not a stash's key, stay.
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`, 1_000 + SIGNIN_MS);
    expect([...area.all.keys()].sort()).toEqual(["tc-guest-pass:L1", signinKey("b".repeat(43)), signinKey(STATE)].sort());
    // An area that cannot be listed is written to all the same.
    const bare: Area & { all: Map<string, string> } = { all: new Map(), getItem: (k) => bare.all.get(k) ?? null, setItem: (k, v) => void bare.all.set(k, v), removeItem: (k) => void bare.all.delete(k) };
    expect(stashSignin(bare, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`)).toBe(true);
  });

  it("any other address is no arrival, and a guest who cancelled at the provider is back at the link with no code", () => {
    const area = tab();
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`);
    expect(signinArrival({ pathname: "/g/L1", search: `?state=${STATE}&code=abc` }, area)).toEqual({ kind: "none" });
    expect(signinArrival({ pathname: "/g/auth/callback/x", search: "" }, area)).toEqual({ kind: "none" });
    expect(area.all.size).toBe(1);
    expect(signinArrival(callback(`?state=${STATE}&error=access_denied`), area)).toMatchObject({ kind: "back", id: "L1", code: null });
    // An error beside a code is still an error.
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`);
    expect(signinArrival(callback(`?state=${STATE}&error=server_error&code=abc`), area)).toMatchObject({ kind: "back", code: null });
  });

  it("restores only the link's own address: a fragment that is not this secret's is not kept", () => {
    const area = tab();
    stashSignin(area, STATE, { id: "L1", secret: SECRET }, "#k=another-secret&x=1");
    expect(signinArrival(callback(`?state=${STATE}&code=abc`), area)).toMatchObject({ address: `/g/L1#k=${SECRET}` });
    // Nothing kept, nothing sent away: a browser whose storage refuses is told so.
    const refusing: Area = { getItem: () => null, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
    expect(stashSignin(refusing, STATE, { id: "L1", secret: SECRET }, `#k=${SECRET}`)).toBe(false);
    expect(stashSignin({ getItem: () => null, setItem: () => {}, removeItem: () => {} }, STATE, { id: "L1", secret: SECRET }, "")).toBe(false);
  });
});
