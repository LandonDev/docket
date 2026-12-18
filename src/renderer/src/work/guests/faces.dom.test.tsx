// @vitest-environment jsdom
/**
 * Who a guest is, in his own window (work/guests/faces.ts): the window asks its host `work.guests.who` once for the
 * people seen on an item, dresses the bar's people with the address it was told, drops the picture presence carried,
 * and answers a caret's and a comment's picture: a guest's looked-up face or none.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasSource } from "@shared/work";
import type { Presence } from "../canvas/kind";

const host = vi.hoisted(() => ({ asks: [] as { env: string; method: string; params: unknown }[], who: {} as Record<string, { email: string; name: string }>, refuse: false, faces: [] as { address: string; url: string }[] }));
vi.mock("../../lib/connection", () => ({
  registry: {
    linkOf: (env: string) => ({
      request: async (method: string, params: unknown) => {
        host.asks.push({ env, method, params });
        if (host.refuse) throw new Error("this key may not do that");
        return host.who;
      },
    }),
  },
}));
vi.mock("../mail/threadJob", () => ({ useThreadJob: () => undefined }));
vi.mock("../shell/lifeos", () => ({
  useLifeosSession: (env: string) => ({ environmentId: env, sector: null, client: null, state: "connecting" }),
  useLifeosQuery: () => ({ status: "ready", value: host.faces }),
}));

const { forgetGuestWho, useGuestFaces, useGuestWho } = await import("./faces");

const DOC: CanvasSource = { at: "lifeos", table: "docs", id: "kdoc1" } as CanvasSource;
const KEN = "guest:L1.ken";
const ANA = "guest:L1.ana";

beforeEach(() => {
  host.asks.length = 0;
  host.who = { [KEN]: { email: "ken@acme.com", name: "Ken Ito" } };
  host.refuse = false;
  host.faces = [];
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

  it("a key that may not ask leaves every guest on initials, and is not asked again for the same people", async () => {
    host.refuse = true;
    const { result, rerender } = renderHook(({ ids }) => useGuestWho("box", DOC, ids), { initialProps: { ids: [KEN] } });
    await act(async () => {});
    rerender({ ids: [KEN] });
    await act(async () => {});
    expect(result.current).toEqual({});
    expect(host.asks).toHaveLength(1);
  });

  it("dresses the bar's guests with their address and LifeOS's picture, and drops the picture presence carried", async () => {
    host.faces = [{ address: "Ken@Acme.com", url: "data:image/png;base64,AAAA" }];
    const item = { sessionId: "t1", source: DOC };
    const { result } = renderHook(() => useGuestFaces("box", item, [KEN, ANA]));
    const people: Presence[] = [
      { id: KEN, name: "Ken Ito", hue: 2, image: "/g/L1/face/ken.tag" },
      { id: ANA, name: "Ana Ruiz", hue: 3, image: "/g/L1/face/ana.tag" },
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
    const theirs = "/g/L1/face/ken.tag";
    expect(result.current.faceFor({ id: KEN, name: "Ken Ito", avatarUrl: theirs })).toBeNull();
    await waitFor(() => expect(result.current.faceFor({ id: KEN, name: "Ken Ito", avatarUrl: theirs })).toBe("data:image/png;base64,AAAA"));
    expect(result.current.faceFor({ id: ANA, name: "Ana Ruiz", avatarUrl: "https://evil.example/a.png" })).toBeNull();
    expect(result.current.faceFor({ id: "guest:L2", name: "The Acme team", avatarUrl: "https://evil.example/a.png" })).toBeNull();
    expect(result.current.faceFor({ id: "owner", name: "Landon Hale", avatarUrl: "https://lh3.googleusercontent.com/a/landon" })).toBe("https://lh3.googleusercontent.com/a/landon");
  });
});
