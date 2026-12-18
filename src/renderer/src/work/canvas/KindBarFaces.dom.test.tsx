// @vitest-environment jsdom
/**
 * A guest's face in the kind's bar, in his own window (docs/agents/work-guests.md "Whose name a caret carries"): a
 * guest whose address the window knows wears the face Mail finds for it (LifeOS's picture, else the host's), and one
 * with no address wears initials. The bar asks the host only inside the scope it is handed, and only by address.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostFaces } from "../mail/face";
import { NO_FEEDS } from "./frame";
import { barPeople, KindBar } from "./KindBar";
import type { Presence } from "./kind";

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

/** A host's faces: what it was asked for, and what it holds. */
function fakeFaces(known: Record<string, string> = {}) {
  const wanted: string[] = [];
  const let_go: string[] = [];
  const faces: HostFaces = {
    subscribe: () => () => {},
    get: (address) => known[address],
    want: (address) => (wanted.push(address), () => void let_go.push(address)),
  };
  return { faces, wanted, let_go };
}

const KEN: Presence = { id: "guest:L1.ken", name: "Ken Ito", hue: 2, address: "ken@acme.com" };
const ANA: Presence = { id: "guest:L1.ana", name: "Ana Ruiz", hue: 3 };
const bar = (presence: Presence[], faces?: HostFaces | null) => render(<KindBar feeds={{ ...NO_FEEDS, presence }} faces={faces} />);
const person = (id: string) => document.querySelector<HTMLElement>(`[data-person="${id}"]`)!;

describe("a guest's face in the bar", () => {
  it("is looked up by the address the window knows, and is initials for a guest with none", () => {
    const { faces, wanted, let_go } = fakeFaces({ "ken@acme.com": "blob:ken" });
    const { unmount } = bar([KEN, ANA], faces);
    // Ken's address is asked of the host, and its picture drawn; Ana, with no address, is her initial and asks nothing.
    expect(wanted).toEqual(["ken@acme.com"]);
    expect(person(KEN.id).querySelector("img")?.getAttribute("src")).toBe("blob:ken");
    expect(person(ANA.id).querySelector("img")).toBeNull();
    expect(person(ANA.id).textContent).toBe("A");
    // The bar says names, as before: no address is written into it.
    expect(document.querySelector("[role=group]")!.getAttribute("aria-label")).toBe("Ken Ito, Ana Ruiz");
    expect(document.body.innerHTML).not.toContain("ken@acme.com");
    unmount();
    expect(let_go).toEqual(["ken@acme.com"]);
  });

  it("stands on initials until the host answers, with the same 20px circle", () => {
    const { faces, wanted } = fakeFaces();
    bar([KEN], faces);
    expect(wanted).toEqual(["ken@acme.com"]);
    const face = person(KEN.id).querySelector<HTMLElement>("[data-slot=avatar]")!;
    expect(face.getAttribute("data-size")).toBe("20");
    expect(face.textContent).toBe("K");
    expect(face.querySelector("img")).toBeNull();
  });

  it("LifeOS's picture wins: the host is not asked for an address LifeOS holds a face of", () => {
    const { faces, wanted } = fakeFaces({ "ken@acme.com": "blob:ken" });
    bar([{ ...KEN, picture: "data:image/png;base64,AAAA" }], faces);
    expect(wanted).toEqual([]);
    expect(person(KEN.id).querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
  });

  it("asks no host outside a scope, and a collaborator's own picture is drawn as it came", () => {
    const { wanted } = fakeFaces();
    bar([KEN, { id: "owner", name: "Landon Hale", hue: 1, image: "https://lh3.googleusercontent.com/a/landon" }], null);
    expect(wanted).toEqual([]);
    expect(person(KEN.id).textContent).toBe("K");
    expect(person("owner").querySelector("img")?.getAttribute("src")).toBe("https://lh3.googleusercontent.com/a/landon");
  });

  it("draws, and so looks up, at most three faces: a fourth person is counted and no face is asked for them", () => {
    const four: Presence[] = ["ken", "ana", "bea", "dan"].map((who, i) => ({ id: `guest:L1.${who}`, name: `${who} X`, hue: ((i % 8) + 1) as NonNullable<Presence["hue"]>, address: `${who}@acme.com` }));
    // What the pane asks the window's lookup about (CanvasPane): the people the bar draws, no one it only counts.
    expect(barPeople(four).map((p) => p.id)).toEqual(["guest:L1.ken", "guest:L1.ana", "guest:L1.bea"]);
    expect(barPeople(four.slice(0, 2))).toHaveLength(2);
    const { faces, wanted } = fakeFaces();
    bar(four, faces);
    expect(wanted).toEqual(["ken@acme.com", "ana@acme.com", "bea@acme.com"]);
    expect(document.querySelectorAll("[data-person]")).toHaveLength(3);
    expect(document.querySelector("[role=group]")!.textContent).toContain("+1");
  });
});
