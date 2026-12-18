// @vitest-environment jsdom
/**
 * Who a guest is, in his own window (work/guests/faces.ts): the window asks the item's host `work.guests.who` once for
 * the people a view shows on an item (and for no one else), again when the host says its guests changed, dresses the bar's people with the address it was told, drops the picture presence carried,
 * and answers a caret's and a comment's picture: a guest's looked-up face or none.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasSource } from "@shared/work";
import type { Presence } from "../canvas/kind";

type Who = Record<string, { email: string; name: string }>;
const host = vi.hoisted(() => ({
  asks: [] as { env: string; method: string; params: unknown }[],
  who: {} as Record<string, { email: string; name: string }>,
  /** what the next asks do instead of answering `who`, first in first out */
  next: [] as ((env: string) => Promise<unknown>)[],
  faces: [] as { address: string; url: string }[],
  opens: new Map<string, Set<() => void>>(),
  pushes: new Map<string, Set<(push: { push: string }) => void>>(),
  job: undefined as { id: string; sector: string } | undefined,
  wanted: [] as string[],
  letGo: [] as string[],
}));
vi.mock("../../lib/connection", () => ({
  registry: {
    linkOf: (env: string) => ({
      request: async (method: string, params: unknown) => {
        host.asks.push({ env, method, params });
        const next = host.next.shift();
        return next ? next(env) : host.who;
      },
      onPush: (listener: (push: { push: string }) => void) => {
        const set = host.pushes.get(env) ?? new Set();
        host.pushes.set(env, set);
        set.add(listener);
        return () => void set.delete(listener);
      },
      onOpen: (listener: () => void) => {
        const set = host.opens.get(env) ?? new Set();
        host.opens.set(env, set);
        set.add(listener);
        return () => void set.delete(listener);
      },
    }),
  },
}));
vi.mock("../mail/threadJob", () => ({ useThreadJob: () => host.job }));
vi.mock("../mail/boxFaces", () => ({
  hostFacesFor: () => ({ subscribe: () => () => {}, get: () => undefined, want: (address: string) => (host.wanted.push(address), () => void host.letGo.push(address)) }),
}));
vi.mock("../shell/lifeos", () => ({
  useLifeosSession: (env: string) => ({ environmentId: env, sector: null, client: null, state: "connecting" }),
  useLifeosQuery: () => ({ status: "ready", value: host.faces }),
}));

const { forgetGuestWho, guestWhoKept, useGuestFaces, useGuestWho } = await import("./faces");

const DOC: CanvasSource = { at: "lifeos", table: "docs", id: "kdoc1" } as CanvasSource;
const KEN = "guest:L1.ken";
const ANA = "guest:L1.ana";
const KENS = { email: "ken@acme.com", name: "Ken Ito" };
const ANAS = { email: "ana@acme.com", name: "Ana Ruiz" };

/** The host says its guests changed. */
const pushGuests = (env: string) => act(async () => host.pushes.get(env)?.forEach((l) => l({ push: "work.guests" })));
/** The link to a host opened anew, after an outage in which a push may have been missed. */
const opened = (env: string) => act(async () => host.opens.get(env)?.forEach((l) => l()));
const lost = () => Object.assign(new Error("connection closed"), { name: "ConnectionLostError" });
/** An ask the test answers when it chooses. */
function deferred() {
  let answer!: (who: Who) => void;
  let fail!: (err: Error) => void;
  const promise = new Promise<unknown>((res, rej) => ((answer = res), (fail = rej)));
  host.next.push(() => promise);
  return { answer: (who: Who) => act(async () => answer(who)), fail: (err: Error) => act(async () => fail(err)) };
}

beforeEach(() => {
  host.asks.length = 0;
  host.who = { [KEN]: KENS };
  host.next.length = 0;
  host.faces = [];
  host.opens.clear();
  host.pushes.clear();
  host.job = undefined;
  host.wanted.length = 0;
  host.letGo.length = 0;
  forgetGuestWho();
});
afterEach(cleanup);

describe("who a guest is, in his window", () => {
  it("asks the item's host once for the people seen there, and again only when someone new comes", async () => {
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await waitFor(() => expect(result.current[KEN]).toEqual({ email: "ken@acme.com", name: "Ken Ito" }));
    expect(host.asks).toEqual([{ env: "box", method: "work.guests.who", params: { source: { at: "lifeos", table: "docs", id: "kdoc1" } } }]);
    // The same people drawn again ask nothing; nor does anyone but a person under a link (the owner, a plain link's guest, an agent).
    rerender({ ids: [KEN, "owner", "guest:L2", "agent:t1"] });
    expect(host.asks).toHaveLength(1);
    // Someone the window has not been told of: one more ask.
    host.who = { ...host.who, [ANA]: { email: "ana@acme.com", name: "Ana Ruiz" } };
    rerender({ ids: [KEN, ANA] });
    await waitFor(() => expect(result.current[ANA]?.email).toBe("ana@acme.com"));
    expect(host.asks).toHaveLength(2);
  });

  it("asks nothing with no guest in the item, and nothing for an item no link can be for", async () => {
    renderHook(() => useGuestWho("box", DOC, ["owner"]));
    renderHook(() => useGuestWho("box", { at: "file", host: "box", path: "/work/Notes.md" } as CanvasSource, [KEN]));
    await act(async () => {});
    expect(host.asks).toEqual([]);
  });

  it("a key that may not ask leaves every guest on initials, and is asked again only when its link opens anew", async () => {
    host.next.push(async () => {
      throw new Error("forbidden: work.guests.who needs admin");
    });
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await act(async () => {});
    rerender({ ids: [KEN] });
    rerender({ ids: [KEN, ANA] });
    await pushGuests("box");
    expect(result.current).toEqual({});
    expect(host.asks).toHaveLength(1);
    // A new session may be a key that may ask.
    await opened("box");
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
    expect(host.asks).toHaveLength(2);
  });

  it("a refusal takes away what was told before it", async () => {
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
    // The key lost its right to ask: the next ask is refused, and Ken's address goes with the answer.
    host.next.push(async () => {
      throw new Error("Only the owner reads who is under a guest link.");
    });
    rerender({ ids: [KEN, ANA] });
    await waitFor(() => expect(result.current).toEqual({}));
    expect(guestWhoKept()).toEqual({ [`box|${JSON.stringify(DOC)}`]: [] });
  });

  it("a link that dropped under the ask is no refusal: the same people are asked about again when it opens, and when the view opens again", async () => {
    host.next.push(async () => {
      throw lost();
    });
    const { result, rerender, unmount } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await act(async () => {});
    expect(result.current).toEqual({});
    // Drawn again with the same people and the link as it was: no storm of asks.
    rerender({ ids: [KEN] });
    await act(async () => {});
    expect(host.asks).toHaveLength(1);
    await opened("box");
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
    expect(host.asks).toHaveLength(2);
    // The view closed after a failure and opened again: asked again.
    unmount();
    host.next.push(async () => {
      throw new Error("work.guests.who timed out after 30 s");
    });
    const first = renderHook(() => useGuestWho("box", DOC, [KEN]));
    await act(async () => {});
    first.unmount();
    const again = renderHook(() => useGuestWho("box", DOC, [KEN]));
    await waitFor(() => expect(again.result.current[KEN]).toEqual(KENS));
    expect(host.asks).toHaveLength(4);
  });

  it("an answer from before an outage is not kept: the link opening anew asks again, and a person removed meanwhile goes", async () => {
    host.who = { [KEN]: KENS, [ANA]: ANAS };
    const { result } = renderHook(() => useGuestWho("box", DOC, [KEN, ANA]));
    await waitFor(() => expect(result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS }));
    // The link drops, he removes Ana on another computer, the push is missed, the link comes back.
    const again = deferred();
    await opened("box");
    expect(host.asks).toHaveLength(2);
    // While the host is asked again, the faces stay as they were.
    expect(result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS });
    await again.answer({ [KEN]: KENS });
    expect(result.current).toEqual({ [KEN]: KENS });
    expect(Object.values(guestWhoKept())).toEqual([[KEN]]);
  });

  it("names only the people a view shows, and keeps no one else's address", async () => {
    host.who = { [KEN]: KENS, [ANA]: ANAS };
    host.job = { id: "w1", sector: "life" };
    const item = { sessionId: "t1", source: DOC };
    // Ana proved an email under the link and is not in this view: the host's answer names her, the window drops her.
    const { result, rerender } = renderHook(({ ids }) => useGuestFaces("box", item, ids), { initialProps: { ids: [KEN] } });
    await waitFor(() => expect(host.wanted).toEqual(["ken@acme.com"]));
    expect(Object.values(guestWhoKept())).toEqual([[KEN]]);
    expect(result.current.dress([{ id: ANA, name: "Ana Ruiz", hue: 3 }])).toEqual([{ id: ANA, name: "Ana Ruiz", hue: 3 }]);
    expect(result.current.faceFor({ id: ANA, name: "Ana Ruiz", avatarUrl: null })).toBeNull();
    // She comes: one more ask, and only now is her photo looked up.
    rerender({ ids: [KEN, ANA] });
    await waitFor(() => expect(host.wanted).toContain("ana@acme.com"));
    expect(host.asks).toHaveLength(2);
    // Ken leaves the view and Ana stays: his address is let go of at once, hers is kept, and nothing is asked.
    host.letGo.length = 0;
    rerender({ ids: [ANA] });
    await waitFor(() => expect(host.letGo).toContain("ken@acme.com"));
    expect(Object.values(guestWhoKept())).toEqual([[ANA]]);
    expect(result.current.dress([{ id: KEN, name: "Ken Ito", hue: 2 }])).toEqual([{ id: KEN, name: "Ken Ito", hue: 2 }]);
    expect(host.asks).toHaveLength(2);
    // Nobody shown: every lookup is let go of, and the window keeps nothing of the item's guests.
    rerender({ ids: [] });
    await waitFor(() => expect(host.letGo).toContain("ana@acme.com"));
    expect(guestWhoKept()).toEqual({});
  });

  it("keeps the people of every open view of an item and no one else: one view closing lets go of only its own, and a late answer names no one who left", async () => {
    host.who = { [KEN]: KENS, [ANA]: ANAS };
    // The bar shows Ken; the document shows Ken's caret and a comment of Ana's.
    const bar = renderHook(() => useGuestWho("box", DOC, [KEN]));
    const doc = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN, ANA] } });
    await waitFor(() => expect(doc.result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS }));
    expect(bar.result.current).toEqual({ [KEN]: KENS });
    expect(Object.values(guestWhoKept())).toEqual([[ANA, KEN]]);
    doc.unmount();
    expect(Object.values(guestWhoKept())).toEqual([[KEN]]);
    // An answer on its way names someone the view stopped showing: she is not kept.
    const BEA = "guest:L1.bea";
    const slow = deferred();
    const again = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN, ANA, BEA] } });
    await act(async () => {});
    again.rerender({ ids: [KEN, BEA] });
    await slow.answer({ [KEN]: KENS, [ANA]: ANAS, [BEA]: { email: "bea@acme.com", name: "Bea Ono" } });
    expect(Object.values(guestWhoKept())).toEqual([[BEA, KEN]]);
    expect(again.result.current[ANA]).toBeUndefined();
  });

  it("when the host says the item's guests changed, the faces stay while it is asked again: then a removed person's address stops driving a lookup", async () => {
    host.job = { id: "w1", sector: "life" };
    const item = { sessionId: "t1", source: DOC };
    const { result } = renderHook(() => useGuestFaces("box", item, [KEN]));
    await waitFor(() => expect(host.wanted).toEqual(["ken@acme.com"]));
    const kens = { id: KEN, name: "Ken Ito", hue: 2 } as const;
    // Someone else proves an email on this host: every push re-asks, and no face blinks to initials meanwhile.
    let again = deferred();
    await pushGuests("box");
    expect(host.asks).toHaveLength(2);
    expect(result.current.dress([kens])[0]).toMatchObject({ address: "ken@acme.com" });
    expect(host.letGo).toEqual([]);
    await again.answer({ [KEN]: KENS });
    expect(result.current.dress([kens])[0]).toMatchObject({ address: "ken@acme.com" });
    expect(host.letGo).toEqual([]);
    // He removes Ken: the answer no longer names him, and only then is the lookup let go of.
    again = deferred();
    await pushGuests("box");
    expect(host.letGo).toEqual([]);
    await again.answer({});
    await waitFor(() => expect(host.letGo).toEqual(["ken@acme.com"]));
    expect(result.current.dress([kens])).toEqual([kens]);
    // He proves again under another address: the next push brings the new one, and only it is looked up.
    host.wanted.length = 0;
    host.who = { [KEN]: { email: "ken@new.example", name: "Ken Ito" } };
    await pushGuests("box");
    await waitFor(() => expect(host.wanted).toEqual(["ken@new.example"]));
    expect(result.current.dress([kens])[0]).toMatchObject({ address: "ken@new.example" });
    // Another host's word of its own guests changes nothing here.
    await pushGuests("mac");
    expect(host.asks).toHaveLength(4);
  });

  it("an ask that fails after the guests changed takes the old answer away: no address is kept on a guess", async () => {
    const { result } = renderHook(() => useGuestWho("box", DOC, [KEN]));
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
    const again = deferred();
    await pushGuests("box");
    expect(result.current[KEN]).toEqual(KENS);
    await again.fail(lost());
    expect(result.current).toEqual({});
    expect(Object.values(guestWhoKept())).toEqual([[]]);
    // The link back: asked again, and Ken stands.
    await opened("box");
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
  });

  it("takes only the newest answer: a slow first answer cannot erase someone who came since", async () => {
    const first = deferred();
    const second = deferred();
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await act(async () => {});
    rerender({ ids: [KEN, ANA] });
    await act(async () => {});
    expect(host.asks).toHaveLength(2);
    await second.answer({ [KEN]: KENS, [ANA]: ANAS });
    expect(result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS });
    // The first ask's answer, from before Ana proved her address, lands last and is not taken.
    await first.answer({ [KEN]: KENS });
    expect(result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS });
    expect(host.asks).toHaveLength(2);
  });

  it("an old ask that fails late does not unmark what a newer ask is finding out", async () => {
    const first = deferred();
    const second = deferred();
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await act(async () => {});
    rerender({ ids: [KEN, ANA] });
    await act(async () => {});
    await first.fail(new Error("connection closed"));
    await second.answer({ [KEN]: KENS, [ANA]: ANAS });
    expect(result.current).toEqual({ [KEN]: KENS, [ANA]: ANAS });
    expect(host.asks).toHaveLength(2);
  });

  it("asks the host that serves the item: a window on another host follows it there, as the document does, and hears that host alone", async () => {
    // The thread is on the Mac; LifeOS's documents are served by the box.
    host.next.push(async () => {
      throw new Error("served elsewhere: box");
    });
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("mac", DOC, ids), { initialProps: { ids: [KEN] } });
    await waitFor(() => expect(result.current[KEN]).toEqual(KENS));
    expect(host.asks.map((a) => a.env)).toEqual(["mac", "box"]);
    // The next ask goes straight to the box.
    host.who = { [KEN]: KENS, [ANA]: ANAS };
    rerender({ ids: [KEN, ANA] });
    await waitFor(() => expect(result.current[ANA]).toEqual(ANAS));
    expect(host.asks.map((a) => a.env)).toEqual(["mac", "box", "box"]);
    // The Mac's word of its own links' guests, and its link opening anew, are not this item's: nothing is asked.
    await pushGuests("mac");
    await opened("mac");
    expect(host.asks).toHaveLength(3);
    expect(host.pushes.get("mac")?.size ?? 0).toBe(0);
    // The box says its guests changed: asked again, of the box.
    host.who = { [ANA]: ANAS };
    await pushGuests("box");
    await waitFor(() => expect(result.current).toEqual({ [ANA]: ANAS }));
    expect(host.asks.map((a) => a.env)).toEqual(["mac", "box", "box", "box"]);
  });

  it("hears the serving host before it asks it: a change pushed while it answers drops that answer, and a first ask it failed is asked again when its link opens", async () => {
    host.next.push(async () => {
      throw new Error("served elsewhere: box");
    });
    // The box's first answer is on its way when the box says a person was removed.
    const old = deferred();
    const { result } = renderHook(() => useGuestWho("mac", DOC, [KEN]));
    await waitFor(() => expect(host.asks.map((a) => a.env)).toEqual(["mac", "box"]));
    expect(host.pushes.get("box")?.size).toBe(1);
    host.who = {};
    await pushGuests("box");
    await waitFor(() => expect(host.asks).toHaveLength(3));
    // The answer from before the change lands last: it names Ken, and is not taken.
    await old.answer({ [KEN]: KENS });
    expect(result.current).toEqual({});
    cleanup();
    forgetGuestWho();
    host.asks.length = 0;
    // The box drops under the first ask it is sent, with the Mac's link up all along.
    host.next.push(
      async () => {
        throw new Error("served elsewhere: box");
      },
      async () => {
        throw lost();
      },
    );
    host.who = { [KEN]: KENS };
    const second = renderHook(() => useGuestWho("mac", DOC, [KEN]));
    await waitFor(() => expect(host.asks.map((a) => a.env)).toEqual(["mac", "box"]));
    await act(async () => {});
    expect(second.result.current).toEqual({});
    await opened("box");
    await waitFor(() => expect(second.result.current[KEN]).toEqual(KENS));
    expect(host.asks.map((a) => a.env)).toEqual(["mac", "box", "box"]);
  });

  it("two views of one item share one answer; the last one closing lets go of it, and of what it heard", async () => {
    const bar = renderHook(() => useGuestWho("box", DOC, [KEN]));
    const comments = renderHook(() => useGuestWho("box", DOC, [KEN]));
    await waitFor(() => expect(comments.result.current[KEN]).toEqual(KENS));
    expect(bar.result.current[KEN]).toEqual(KENS);
    expect(host.asks).toHaveLength(1);
    expect(host.pushes.get("box")?.size).toBe(1);
    bar.unmount();
    expect(Object.values(guestWhoKept())).toEqual([[KEN]]);
    comments.unmount();
    expect(guestWhoKept()).toEqual({});
    expect(host.pushes.get("box")?.size).toBe(0);
    expect(host.opens.get("box")?.size).toBe(0);
  });

  it("dresses the bar's guests with their address and LifeOS's picture, and drops the picture presence carried", async () => {
    host.faces = [{ address: "Ken@Acme.com", url: "data:image/png;base64,AAAA" }];
    const item = { sessionId: "t1", source: DOC };
    const { result } = renderHook(() => useGuestFaces("box", item, [KEN, ANA]));
    const people: Presence[] = [
      { id: KEN, name: "Ken Ito", hue: 2, image: "/g/L1/face/TTTTTTTTTTTTTTTTTTTTTTTT" },
      { id: ANA, name: "Ana Ruiz", hue: 3, image: "/g/L1/face/UUUUUUUUUUUUUUUUUUUUUUUU" },
      { id: "owner", name: "Landon Hale", hue: 1, image: "https://lh3.googleusercontent.com/a/landon" },
    ];
    // Before the host answers, a guest already wears no picture of their page's: this window cannot load it.
    expect(result.current.dress(people)).toEqual([{ id: KEN, name: "Ken Ito", hue: 2 }, { id: ANA, name: "Ana Ruiz", hue: 3 }, people[2]]);
    await waitFor(() => expect(result.current.dress(people)[0]).toEqual({ id: KEN, name: "Ken Ito", hue: 2, address: "ken@acme.com", picture: "data:image/png;base64,AAAA" }));
    // Ana is not among the people the host named (removed since): initials, no address.
    expect(result.current.dress(people)[1]).toEqual({ id: ANA, name: "Ana Ruiz", hue: 3 });
    // No guest among the people: the list is handed back as it came.
    const mine = [people[2]!];
    expect(result.current.dress(mine)).toBe(mine);
  });

  it("a guest's caret and comment wear the looked-up face or none; anyone else's picture stands as sent", async () => {
    host.faces = [{ address: "ken@acme.com", url: "data:image/png;base64,AAAA" }];
    const item = { sessionId: "t1", source: DOC };
    const { result } = renderHook(() => useGuestFaces("box", item, [KEN, ANA]));
    const theirs = "/g/L1/face/TTTTTTTTTTTTTTTTTTTTTTTT";
    expect(result.current.faceFor({ id: KEN, name: "Ken Ito", avatarUrl: theirs })).toBeNull();
    await waitFor(() => expect(result.current.faceFor({ id: KEN, name: "Ken Ito", avatarUrl: theirs })).toBe("data:image/png;base64,AAAA"));
    expect(result.current.faceFor({ id: ANA, name: "Ana Ruiz", avatarUrl: "https://evil.example/a.png" })).toBeNull();
    expect(result.current.faceFor({ id: "guest:L2", name: "The Acme team", avatarUrl: "https://evil.example/a.png" })).toBeNull();
    expect(result.current.faceFor({ id: "owner", name: "Landon Hale", avatarUrl: "https://lh3.googleusercontent.com/a/landon" })).toBe("https://lh3.googleusercontent.com/a/landon");
  });
});
