// @vitest-environment jsdom
/** Purdue faces from the box in the window: asked in batches, kept by their lifetime, under LifeOS's pictures. */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfficeFace } from "@shared/contract-work-office";
import { BATCH, makeHostFaces, WAIT_MS } from "./boxFaces";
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
