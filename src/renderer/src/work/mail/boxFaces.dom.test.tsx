// @vitest-environment jsdom
/** Purdue faces from the box in the window: asked in batches, kept by their lifetime, under LifeOS's pictures. */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfficeFace } from "@shared/contract-work-office";
import { AWAY_MS, BATCH, facesAsker, makeHostFaces, useMailOpened, WAIT_MS, type BoxFaces, type FaceHost } from "./boxFaces";
import { Face, HostFacesScope, type HostFaces } from "./face";

const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xd9));
let blobs = 0;
const revoked: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  blobs = 0;
  revoked.length = 0;
  URL.createObjectURL = () => `blob:face-${++blobs}`;
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
  // jsdom loads no image: a picture the browser has at once stands in for one.
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 1;
      src = "";
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A host that answers a photo for Purdue addresses and none for the rest, counting its asks. */
function host(now: { t: number }) {
  const asks: string[][] = [];
  const ask = async (addresses: string[]): Promise<Record<string, OfficeFace>> => {
    asks.push(addresses);
    return Object.fromEntries(addresses.map((a) => [a, a.endsWith("@purdue.edu") ? { type: "image/jpeg", bytes: JPEG, until: now.t + 1000 } : { until: now.t + 1000 }]));
  };
  return { asks, ask };
}

const tick = () => act(async () => void (await vi.advanceTimersByTimeAsync(WAIT_MS + 1)));

describe("faces from the box", () => {
  it(`asks in batches of at most ${BATCH}, a moment after the faces mount, each address once until its answer runs out`, async () => {
    const now = { t: 0 };
    const { asks, ask } = host(now);
    const faces = makeHostFaces(ask, () => now.t);
    for (let i = 0; i < 25; i++) faces.want(`P${i}@purdue.edu`);
    faces.want("p0@purdue.edu");
    expect(asks).toEqual([]);
    await tick();
    await tick();
    expect(asks.map((a) => a.length)).toEqual([20, 5]);
    expect(faces.get("p3@purdue.edu")).toMatch(/^blob:/);
    faces.want("p3@purdue.edu");
    await tick();
    expect(asks).toHaveLength(2);
    // once its answer ran out it is asked again, and its picture stays until the new one comes
    now.t = 2000;
    faces.want("p3@purdue.edu");
    expect(faces.get("p3@purdue.edu")).toMatch(/^blob:/);
    await tick();
    expect(asks.at(-1)).toEqual(["p3@purdue.edu"]);
  });

  it("asks for no address whose last face left before the batch went; one still shown by another face is asked", async () => {
    const now = { t: 0 };
    const { asks, ask } = host(now);
    const faces = makeHostFaces(ask, () => now.t);
    // A guest's face mounts and, before the batch's 120 ms are up, the host says he removed them: the face lets go.
    const gone = faces.want("ken@acme.com");
    const stays = faces.want("ana@purdue.edu");
    const twice = [faces.want("bea@purdue.edu"), faces.want("bea@purdue.edu")];
    expect(faces.counts()).toMatchObject({ pending: 3, shown: 3 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(WAIT_MS - 20)));
    gone();
    twice[0]!();
    expect(faces.counts()).toMatchObject({ pending: 2, shown: 2 });
    await tick();
    expect(asks).toEqual([["ana@purdue.edu", "bea@purdue.edu"]]);
    // With every face gone before the timer fires, nothing is sent at all.
    const only = faces.want("dan@purdue.edu");
    only();
    await tick();
    expect(asks).toHaveLength(1);
    expect(faces.counts().pending).toBe(0);
    // Shown again later, it is asked then.
    faces.want("ken@acme.com");
    await tick();
    expect(asks.at(-1)).toEqual(["ken@acme.com"]);
    stays();
    twice[1]!();
  });

  it("keeps a picture through a later answer with none, and leaves a refusing workspace alone for an hour", async () => {
    const now = { t: 0 };
    let answer: "photo" | "later" | "refuse" = "photo";
    const asks: string[][] = [];
    const faces = makeHostFaces(async (addresses) => {
      asks.push(addresses);
      if (answer === "refuse") throw new Error("This workspace's mail does not go through Outlook on the web on the box");
      return Object.fromEntries(addresses.map((a) => [a, answer === "photo" ? { type: "image/jpeg", bytes: JPEG, until: now.t + 10 } : { until: now.t + 10 }]));
    }, () => now.t);
    faces.want("ann@purdue.edu");
    await tick();
    const first = faces.get("ann@purdue.edu");
    answer = "later";
    now.t = 20;
    faces.want("ann@purdue.edu");
    await tick();
    expect(faces.get("ann@purdue.edu")).toBe(first);
    answer = "refuse";
    now.t = 40;
    faces.want("bo@purdue.edu");
    await tick();
    faces.want("cy@purdue.edu");
    await tick();
    expect(asks).toHaveLength(3);
    now.t += 3_600_001;
    faces.want("cy@purdue.edu");
    await tick();
    expect(asks).toHaveLength(4);
  });
});

describe("a face in Mail", () => {
  const scope = (faces: HostFaces, el: React.ReactNode) => <HostFacesScope value={faces}>{el}</HostFacesScope>;

  it("draws the box's picture for an address LifeOS holds none of, its initials until then", async () => {
    const now = { t: 0 };
    const { ask, asks } = host(now);
    const faces = makeHostFaces(ask, () => now.t);
    const { container } = render(scope(faces, <Face name="Ann Lee" address="ann@purdue.edu" size="row" />));
    expect(container.textContent).toBe("AL");
    await tick();
    expect(asks).toEqual([["ann@purdue.edu"]]);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:face-1");
  });

  it("asks the box for nothing when LifeOS holds a picture, a face is a list's mark, or no Mail gives a scope", async () => {
    const now = { t: 0 };
    const { ask, asks } = host(now);
    const faces = makeHostFaces(ask, () => now.t);
    render(
      scope(
        faces,
        <>
          <Face name="Ann Lee" address="ann@purdue.edu" picture="data:image/png;base64,AAAA" size="row" />
          <Face name="Weekly" address="list@purdue.edu" mark="list" size="row" />
        </>,
      ),
    );
    render(<Face name="Bo Wu" address="bo@purdue.edu" size="row" />);
    await tick();
    expect(asks).toEqual([]);
  });
});

describe("his opening Mail", () => {
  /** A host whose browser is stopped: "not now" until an open ask, then photos; each ask kept with whether it opened. */
  function stoppedHost(now: { t: number }) {
    const asks: { addresses: string[]; open: boolean }[] = [];
    const ask = async (addresses: string[], open: boolean): Promise<Record<string, OfficeFace>> => {
      asks.push({ addresses, open });
      return Object.fromEntries(addresses.map((a) => [a, open ? { type: "image/jpeg", bytes: JPEG, until: now.t + 72 * 3_600_000 } : { until: now.t + 600_000, later: true as const }]));
    };
    return { asks, ask };
  }

  it("says open with the one batch after it, asking again the faces on screen that were answered \"not now\"", async () => {
    const now = { t: 0 };
    const { asks, ask } = stoppedHost(now);
    const faces = makeHostFaces(ask, () => now.t);
    const off = faces.want("ann@purdue.edu");
    await tick();
    expect(asks).toEqual([{ addresses: ["ann@purdue.edu"], open: false }]);
    faces.opened();
    await tick();
    expect(asks.at(-1)).toEqual({ addresses: ["ann@purdue.edu"], open: true });
    expect(faces.get("ann@purdue.edu")).toMatch(/^blob:/);
    // a later batch of faces that came into view says nothing of opening
    faces.want("bo@purdue.edu");
    await tick();
    expect(asks.at(-1)).toEqual({ addresses: ["bo@purdue.edu"], open: false });
    off();
  });

  it("sends nothing, so starts nothing, when every face on screen has a picture or a \"none\" still holding", async () => {
    const now = { t: 0 };
    const asks: boolean[] = [];
    const faces = makeHostFaces(async (addresses, open) => {
      asks.push(open);
      return { [addresses[0]!]: { type: "image/jpeg", bytes: JPEG, until: 1e9 }, ...(addresses[1] ? { [addresses[1]]: { until: 1e9 } } : {}) };
    }, () => now.t);
    faces.want("ann@purdue.edu");
    faces.want("bo@purdue.edu");
    await tick();
    expect(asks).toEqual([false]);
    faces.opened();
    await tick();
    expect(asks).toEqual([false]);
  });

  it("is the Mail view's entering, armed before its faces ask, and its window coming forward after 15 minutes away", async () => {
    const now = { t: 0 };
    const { asks, ask } = stoppedHost(now);
    const faces: BoxFaces = makeHostFaces(ask, () => now.t);
    render(
      <HostFacesScope value={faces}>
        <Opened faces={faces} />
        <Face name="Ann Lee" address="ann@purdue.edu" size="row" />
      </HostFacesScope>,
    );
    await tick();
    expect(asks).toEqual([{ addresses: ["ann@purdue.edu"], open: true }]);
    const opened = vi.spyOn(faces, "opened");
    const t0 = Date.now();
    window.dispatchEvent(new Event("blur"));
    vi.setSystemTime(t0 + AWAY_MS - 1000);
    window.dispatchEvent(new Event("focus"));
    expect(opened).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("blur"));
    vi.setSystemTime(Date.now() + AWAY_MS);
    window.dispatchEvent(new Event("focus"));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  function Opened({ faces }: { faces: BoxFaces }) {
    useMailOpened(faces);
    return null;
  }
});

describe("which host answers", () => {
  /** His Mac (no Outlook on the web: it refuses) and the box (answers by sector); each call kept with its params. */
  function hosts() {
    const calls: { host: string; params: Record<string, unknown> }[] = [];
    const host = (environmentId: string, answer: (p: Record<string, unknown>) => Record<string, OfficeFace>, connected = true): FaceHost => ({
      environmentId,
      connected,
      request: async <T,>(_m: string, params: unknown) => {
        calls.push({ host: environmentId, params: params as Record<string, unknown> });
        return answer(params as Record<string, unknown>) as T;
      },
    });
    const mac = host("mac", () => {
      throw new Error("Faces from Outlook come only from the box, where Outlook on the web runs.");
    });
    const box = host("box", (p) => Object.fromEntries((p.addresses as string[]).map((a) => [a, { type: "image/jpeg", bytes: JPEG, until: 1e12 }])));
    const phone = host("other", () => ({}), false);
    return { calls, mac, box, phone };
  }

  it("asks the box by sector when the workspace is his Mac's, and keeps asking it there", async () => {
    const { calls, mac, box, phone } = hosts();
    const ask = facesAsker(() => mac, () => [mac, phone, box], "w-mac-purdue", "purdue");
    const got = await ask(["ann@purdue.edu"], true);
    expect(got["ann@purdue.edu"]).toMatchObject({ type: "image/jpeg" });
    expect(calls.map((c) => c.host)).toEqual(["mac", "box"]);
    expect(calls[1]!.params).toEqual({ addresses: ["ann@purdue.edu"], open: true, sector: "purdue" });
    await ask(["bo@purdue.edu"], false);
    expect(calls.map((c) => c.host)).toEqual(["mac", "box", "box"]);
  });

  it("asks the workspace's own host alone when it answers (the box's own Purdue Mail)", async () => {
    const { calls, box, mac } = hosts();
    await facesAsker(() => box, () => [mac, box], "w-box-purdue", "purdue")(["ann@purdue.edu"], false);
    expect(calls).toEqual([{ host: "box", params: { addresses: ["ann@purdue.edu"], workspaceId: "w-box-purdue" } }]);
  });

  it("is the own host's refusal when no host answers, so the store goes quiet and says why", async () => {
    const { mac } = hosts();
    await expect(facesAsker(() => mac, () => [mac], "w", "purdue")(["ann@purdue.edu"], false)).rejects.toThrow("only from the box");
  });
});

describe("a failed ask, told to us", () => {
  it("warns with the method and the error's words (no address), counts it, and hands it to the stall line", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const told: { words: string; failures: number }[] = [];
    const faces = makeHostFaces(
      async () => {
        throw new Error("Work is off on this host");
      },
      Date.now,
      (words, c) => void told.push({ words, failures: c.failures }),
    );
    faces.want("ann@purdue.edu");
    await tick();
    expect(warn).toHaveBeenCalledWith("work.office.faces failed: Work is off on this host");
    expect(told).toEqual([{ words: "Work is off on this host", failures: 1 }]);
    expect(faces.counts()).toMatchObject({ asks: 1, failures: 1, lastError: "Work is off on this host", known: 1, pictures: 0 });
    expect(faces.counts().refusedForMs).toBeGreaterThan(0);
    expect(JSON.stringify(warn.mock.calls) + JSON.stringify(told)).not.toContain("ann@");
    warn.mockRestore();
  });
});

