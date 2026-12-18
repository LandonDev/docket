// @vitest-environment jsdom
/**
 * The guest's page around a project's link: the line, a document opened in
 * place with the way back, one that leaves the project closed at the page's
 * next read, and a link that ends while a document is open.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestProjection } from "@shared/work/guestProjection";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.scrollTo ??= () => {};
window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;

const projection = (docs = [{ id: "kdocrun", title: "Run of show" }]): GuestProjection => ({
  project: { id: "kproj1", name: "Spring LAN", status: "active", description: "", docId: null },
  counts: { todo: 1, doing: 0, waiting: 0, done: 0 },
  tasks: [{ id: "ktask1", key: "PUR-1", parentId: null, rank: "a", title: "Book the ballroom", status: "todo", priority: null, dueAt: null, notes: "" }],
  truncated: false,
  docs,
  sheets: [],
});

/** When the link ends: far enough off that no run of these tests is past it (2026-12-18 was, from that evening on). */
const UNTIL = Date.UTC(2099, 11, 18);

/** The service: the link's projection now (null: the link is gone), and a listed document's text. */
const service = { now: projection() as GuestProjection | null, text: "Check-in opens at the north doors.", docDown: false };

beforeEach(() => {
  service.now = projection();
  service.text = "Check-in opens at the north doors.";
  service.docDown = false;
  window.history.pushState(null, "", `/g/L1#k=${"k".repeat(43)}`);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { table?: string; id?: string };
    const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
    if (!service.now) return answer(403, { error: "gone" });
    if (new URL(url).pathname.endsWith("/open")) return answer(200, { kind: "project", role: "view", name: "Dana Lee", title: "Spring LAN", owner: "Landon Hale", expiresAt: UNTIL, me: "guest:L1", projection: service.now });
    if (!service.now.docs.some((d) => d.id === body.id)) return answer(403, { error: "gone" });
    if (service.docDown) return answer(500, { error: "down" });
    return answer(200, { kind: "doc", role: "view", title: "Run of show", expiresAt: 0, me: "guest:L1", doc: body.id, markdown: service.text });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const { GuestApp, forgetArrival, tab } = await import("./GuestApp");
const line = () => document.querySelector("header") as HTMLElement;
// The project's screens are a chunk of their own: the first find waits for it to load.
const first = (words: string) => screen.findByText(words, {}, { timeout: 8000 });

describe("a project's link on the guest's page", () => {
  it("says the project, whose it is, that the guest can view and until when, with the screens' switch in the line", async () => {
    render(<GuestApp />);
    expect(await first("Book the ballroom")).toBeTruthy();
    expect(line().textContent).toMatch(/Spring LAN.*Landon Hale.*Can view.*until/);
    expect(screen.getAllByText("Spring LAN", { exact: true })).toHaveLength(1);
    expect(within(line()).getByRole("tab", { name: "Board" })).toBeTruthy();
    expect(within(line()).queryByRole("button", { name: /Back/ })).toBeNull();
    // Under the line the page is the sheets' stage wherever a document is drawn as sheets (DocPage.tsx).
    expect(document.querySelector("main")!.className.split(" ")).toContain("has-[.te-pages-stage]:bg-(--stage)");
  });

  it("opens a document in place as its text, with the way back first in the line", async () => {
    render(<GuestApp />);
    fireEvent.click(await first("Run of show"));
    expect(await screen.findByText("Check-in opens at the north doors.")).toBeTruthy();
    // Text, not an editor: nothing to type in, and the project's own controls are out of the line.
    expect(document.querySelectorAll("[contenteditable='true'], textarea, input")).toHaveLength(0);
    expect(within(line()).queryByRole("tab", { name: "Board" })).toBeNull();
    expect(line().textContent).toMatch(/Run of show.*Landon Hale.*Can view/);
    fireEvent.click(within(line()).getByRole("button", { name: "Back to Spring LAN" }));
    expect(screen.queryByText("Check-in opens at the north doors.")).toBeNull();
    expect((document.querySelector("[data-guest-project]") as HTMLElement).hidden).toBe(false);
  });

  it("closes a document the project no longer lists at its next read, and reads an open one again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<GuestApp />);
    fireEvent.click(await first("Run of show"));
    await screen.findByText("Check-in opens at the north doors.");
    service.text = "Check-in opens at the south doors.";
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(await screen.findByText("Check-in opens at the south doors.")).toBeTruthy();
    service.now = projection([]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    await waitFor(() => expect(document.querySelector("[data-guest-doc]")).toBeNull());
    expect((document.querySelector("[data-guest-project]") as HTMLElement).hidden).toBe(false);
  });

  it("says the link no longer opens anything when it ends while a document is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<GuestApp />);
    fireEvent.click(await first("Run of show"));
    await screen.findByText("Check-in opens at the north doors.");
    service.now = null;
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(await screen.findByText("This link no longer opens anything")).toBeTruthy();
  });

  it("says a document that did not open as the page's own failures are said, with Retry", async () => {
    service.docDown = true;
    render(<GuestApp />);
    const row = (await first("Run of show")).closest<HTMLElement>("button, a, [tabindex]")!;
    row.focus();
    fireEvent.click(row);
    expect(await screen.findByText("Couldn't open this document")).toBeTruthy();
    expect(screen.getByText("Try again in a minute.")).toBeTruthy();
    service.docDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    // The failure stays in view while Retry spins, never bones in its place (council R2-D8).
    expect(screen.getByText("Couldn't open this document")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true");
    expect(await screen.findByText("Check-in opens at the north doors.")).toBeTruthy();
    // Back gives the focus to the row that opened the document (council R2-D7).
    fireEvent.click(within(line()).getByRole("button", { name: "Back to Spring LAN" }));
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it("puts a task page's way back first in the line, where a document's is, and Escape goes back from either", async () => {
    render(<GuestApp />);
    fireEvent.click(await first("Book the ballroom"));
    fireEvent.click(await screen.findByRole("button", { name: "Open task" }));
    const back = await within(line()).findByRole("button", { name: "Back to Spring LAN" });
    // First in the line, before the glyph and the project's name; a task's key is no longer drawn beside them.
    expect(line().firstElementChild!.contains(back)).toBe(true);
    expect(line().textContent).toContain("Spring LAN");
    expect(line().textContent).not.toContain("PUR-1");
    expect(within(line()).queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(within(line()).queryByRole("button", { name: /Back/ })).toBeNull());
    // A document's way back is in the same place, and Escape leaves it too.
    fireEvent.click(await first("Run of show"));
    await screen.findByText("Check-in opens at the north doors.");
    expect(line().firstElementChild).toBe(within(line()).getByRole("button", { name: "Back to Spring LAN" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Check-in opens at the north doors.")).toBeNull());
    expect((document.querySelector("[data-guest-project]") as HTMLElement).hidden).toBe(false);
  });
});

describe("a face in the project's screens", () => {
  it("is the desktop's face on the shared Avatar: one letter at 11px medium under 24px, on the image outline", async () => {
    const { Face } = await import("./ProjectPage");
    const { container } = render(<Face name="Dana Lee" size={20} />);
    const face = container.firstElementChild as HTMLElement;
    expect(face.dataset.slot).toBe("avatar");
    expect(face.dataset.size).toBe("20");
    expect(face.textContent).toBe("D");
    for (const part of ["text-[11px]", "font-medium", "outline-image-outline", "-outline-offset-1"]) expect(face.classList).toContain(part);
    expect(face.className).not.toMatch(/text-\[(7|8)px\]/);
    cleanup();
    expect((render(<Face name="Dana Lee" size={16} />).container.firstElementChild as HTMLElement).dataset.size).toBe("16");
  });
});

describe("who else is in the file, in the page's line", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: ["Landon Hale", "Sam Ito", "Kim Park", "Avery Cole", "Jo Reed"][i]!, color: ["#3b82f6", "#8b5cf6", "#22c55e", "#ef4444", "#f97316"][i]! }));

  it("draws nobody when the guest is alone", async () => {
    const { Faces } = await import("./GuestApp");
    expect(render(<Faces people={[]} />).container.firstChild).toBeNull();
  });

  it("draws each as the app's 20px face, the later ones lapped 6px over a ring of the page's ground, each ringed in their caret's hue", async () => {
    const { Faces } = await import("./GuestApp");
    const { container } = render(<Faces people={people(2)} />);
    const group = container.querySelector("[data-guest-faces]") as HTMLElement;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe("Also here: Landon Hale, Sam Ito");
    const [first, second] = [...group.querySelectorAll<HTMLElement>("[data-person]")];
    expect(first!.title).toBe("Landon Hale");
    expect(first!.className).not.toContain("-ms-1.5");
    expect(second!.className.split(" ")).toEqual(expect.arrayContaining(["-ms-1.5", "shadow-[0_0_0_2px_var(--background)]"]));
    expect(first!.style.getPropertyValue("--face-ring")).toBe("#3b82f6");
    const face = first!.querySelector("[data-slot=avatar]") as HTMLElement;
    expect(face.dataset.size).toBe("20");
    expect(face.textContent).toBe("L");
    expect(face.className).toContain("outline-(--face-ring)");
  });

  it("a person whose sign-in gave a picture wears it; a picture from anywhere but this origin's face route is not drawn", async () => {
    const { Faces, ownFace } = await import("./GuestApp");
    // jsdom loads no image: a picture the browser has at once stands in for one.
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        naturalWidth = 1;
        src = "";
      },
    );
    const own = `/g/L1/face/${"T".repeat(24)}`;
    const { container } = render(
      <Faces
        people={[
          { id: "guest:L1.ken", name: "Ken Ito", color: "#3b82f6", image: own },
          { id: "guest:L1.ana", name: "Ana Ruiz", color: "#22c55e", image: null },
          { id: "owner", name: "Landon Hale", color: "#ef4444", image: "https://evil.example/me.png" },
        ]}
      />,
    );
    const [ken, ana, his] = [...container.querySelectorAll<HTMLElement>("[data-person]")];
    expect(ken!.querySelector("img")?.getAttribute("src")).toBe(own);
    expect(ana!.querySelector("img")).toBeNull();
    expect(ana!.textContent).toBe("A");
    expect(his!.querySelector("img")).toBeNull();
    for (const no of ["https://evil.example/me.png", "//evil.example/g/L1/face/TTTTTTTTTTTTTTTTTTTT", "/g/L1/face/../open", "/g/L1/face/ken.TTTTTTTTTTTTTTTTTTTT", "/g/L1/face/short", "data:image/png;base64,AAAA", "javascript:alert(1)", "", null, undefined]) expect(ownFace(no), String(no)).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("shows four as four, and five or more as three and a count", async () => {
    const { Faces } = await import("./GuestApp");
    const four = render(<Faces people={people(4)} />);
    expect(four.container.querySelectorAll("[data-person]")).toHaveLength(4);
    expect(four.container.textContent).not.toContain("+");
    cleanup();
    const five = render(<Faces people={people(5)} />);
    expect(five.container.querySelectorAll("[data-person]")).toHaveLength(3);
    expect(five.container.textContent).toContain("+2");
    expect(five.container.querySelector("[data-guest-faces]")!.getAttribute("aria-label")).toContain("Jo Reed");
  });
});

describe("a page that does not open", () => {
  it("says a link past the end time it was given ended, with the day and whose it was; any other end says only that it opens nothing", async () => {
    const { Ended } = await import("./GuestApp");
    const until = Date.UTC(2026, 11, 18, 18);
    const day = new Date(until).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    vi.useFakeTimers({ now: until + 60_000 });
    render(<Ended why="gone" owner={false} kept={{ until, owner: "Landon Hale" }} retry={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe(`This link ended ${day}`);
    expect(screen.getByText("Ask Landon Hale for a new one if you still need it.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    vi.setSystemTime(until - 60_000);
    render(<Ended why="gone" owner={false} kept={{ until, owner: "Landon Hale" }} retry={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe("This link no longer opens anything");
    cleanup();
    render(<Ended why="gone" owner={false} retry={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe("This link no longer opens anything");
  });

  it("makes a document's or a sheet's title the page's heading, never a project's (council R4-D3)", async () => {
    const { titleTagOf } = await import("./GuestApp");
    expect([titleTagOf("doc"), titleTagOf("sheet"), titleTagOf("project"), titleTagOf(undefined)]).toEqual(["h1", "h1", "span", "span"]);
  });

  it("says a host out of reach, or still starting after the wait, cannot be reached, with Retry: never that the link ended", async () => {
    const { Ended } = await import("./GuestApp");
    for (const why of ["down", "starting"] as const) {
      let tried = 0;
      render(<Ended why={why} owner={false} kept={{ until: 1, owner: "Landon Hale" }} retry={() => void tried++} />);
      expect(screen.getByRole("heading").textContent).toBe("This page cannot be reached right now");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(tried).toBe(1);
      cleanup();
    }
    // While it asks again the page stays and Retry spins in its glyph's place (council R3-D3).
    render(<Ended why="down" owner={false} retry={() => {}} retrying />);
    expect(screen.getByRole("heading").textContent).toBe("This page cannot be reached right now");
    const retry = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    expect([retry.disabled, retry.getAttribute("aria-busy")]).toEqual([true, "true"]);
    cleanup();
  });

  it("waits out a host that is starting under the page's bones, and opens when it can say the link stands", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let asked = 0;
    const open = fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (new URL(url).pathname.endsWith("/open") && ++asked <= 2 ? ({ ok: false, status: 503, json: async () => ({ error: "starting" }) } as Response) : open(url, init)));
    render(<GuestApp />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    // Still the bones: no end, no unreachable screen.
    expect(screen.queryByRole("heading", { name: /no longer opens|cannot be reached/ })).toBeNull();
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(4100)));
    expect(await first("Book the ballroom")).toBeTruthy();
    expect(asked).toBe(3);
  });

  it("remembers the link when it opens, so the same browser can say it ended once it has", async () => {
    render(<GuestApp />);
    await first("Book the ballroom");
    expect(JSON.parse(localStorage.getItem("tc-guest:L1")!)).toMatchObject({ until: UNTIL, owner: "Landon Hale" });
    cleanup();
    service.now = null;
    vi.useFakeTimers({ now: UNTIL + 86_400_000, shouldAdvanceTime: true });
    render(<GuestApp />);
    const day = new Date(UNTIL).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(await screen.findByText(`This link ended ${day}`)).toBeTruthy();
    expect(screen.getByText("Ask Landon Hale for a new one if you still need it.")).toBeTruthy();
    localStorage.clear();
  });
});

describe("a link that asks who its guest is", () => {
  const who = { error: "who", gate: { kind: "domain", domains: ["purdue.edu"] }, ways: ["code"], owner: "Landon Hale" };
  const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
  /** The host of a gated link: opens for `pass-1` alone, and answers the gate's calls. */
  const gated = (o: { removed?: boolean } = {}) => {
    const asks: { path: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      asks.push({ path, body });
      if (path.endsWith("/who/code")) return answer(200, { state: "sent" });
      if (path.endsWith("/who/code/check")) return body.code === "418203" ? answer(200, { state: "ok", pass: "pass-1" }) : answer(200, { state: "wrong", left: 4 });
      if (path.endsWith("/who/code/state")) return answer(200, { code: "live" });
      if (o.removed) return answer(403, { error: "removed" });
      if (body.pass !== "pass-1") return answer(401, who);
      return answer(200, { kind: "project", role: "view", name: "Dana Lee", title: "Spring LAN", owner: "Landon Hale", expiresAt: Date.UTC(2026, 11, 18), me: "guest:L1.p7", projection: service.now });
    });
    return asks;
  };
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  const gate = () => screen.findByText("Landon Hale shared this with certain people.", {}, { timeout: 8000 });

  it("draws the gate in place of the item: his name, no title, no line, and never the words of an end", async () => {
    const asks = gated();
    render(<GuestApp />);
    expect(await gate()).toBeTruthy();
    expect(asks[0]).toEqual({ path: "/g/L1/open", body: { secret: "k".repeat(43) } });
    expect(document.querySelector("header")).toBeNull();
    expect(screen.queryByText(/Spring LAN/)).toBeNull();
    expect(screen.queryByText(/no longer opens|cannot be reached|Too many tries/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("opens with the pass a right code earns, sent with the secret; a wrong code opens nothing", async () => {
    const asks = gated();
    render(<GuestApp />);
    await gate();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dana Lee" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dana@purdue.edu" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    const code = await screen.findByLabelText(/Enter the 6-digit code for/);
    expect(sessionStorage.getItem("tc-guest-code:L1")).toContain("dana@purdue.edu");
    await act(async () => void fireEvent.change(code, { target: { value: "000000" } }));
    expect(screen.getByRole("alert").textContent).toBe("That code is not right. 4 tries left.");
    expect(asks.filter((a) => a.path.endsWith("/open"))).toHaveLength(1);
    await act(async () => void fireEvent.change(code, { target: { value: "418203" } }));
    expect(await first("Book the ballroom")).toBeTruthy();
    expect(localStorage.getItem("tc-guest-pass:L1")).toBe("pass-1");
    expect(sessionStorage.getItem("tc-guest-code:L1")).toBeNull();
    expect(asks.filter((a) => a.path.endsWith("/open")).at(-1)?.body).toEqual({ secret: "k".repeat(43), pass: "pass-1" });
  });

  it("a visit with the pass kept opens at once, and a pass written by another tab opens a tab at the gate", async () => {
    localStorage.setItem("tc-guest-pass:L1", "pass-1");
    gated();
    render(<GuestApp />);
    expect(await first("Book the ballroom")).toBeTruthy();
    cleanup();
    localStorage.clear();
    const asks = gated();
    render(<GuestApp />);
    await gate();
    localStorage.setItem("tc-guest-pass:L1", "pass-1");
    await act(async () => void window.dispatchEvent(Object.assign(new Event("storage"), { key: "tc-guest-pass:L1", newValue: "pass-1" })));
    expect(await first("Book the ballroom")).toBeTruthy();
    expect(asks.at(-1)?.body).toMatchObject({ pass: "pass-1" });
  });

  it("a person he removed is told so in its own words, and the pass leaves this device", async () => {
    localStorage.setItem("tc-guest-pass:L1", "pass-1");
    localStorage.setItem("tc-guest:L1", JSON.stringify({ until: Date.UTC(2026, 11, 18), owner: "Landon Hale" }));
    gated({ removed: true });
    render(<GuestApp />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("You no longer have access to this");
    expect(screen.getByText("Ask Landon Hale if you still need it.")).toBeTruthy();
    expect(localStorage.getItem("tc-guest-pass:L1")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a link that ends wipes the pass with everything else", async () => {
    localStorage.setItem("tc-guest-pass:L1", "pass-1");
    service.now = null;
    render(<GuestApp />);
    expect(await screen.findByText("This link no longer opens anything")).toBeTruthy();
    expect(localStorage.getItem("tc-guest-pass:L1")).toBeNull();
  });

  it("a page open under a pass that ended meets the gate, not an end, when one of its parts is told the link is gone", async () => {
    localStorage.setItem("tc-guest-pass:L1", "pass-1");
    document.title = "Docket";
    gated();
    render(<GuestApp />);
    await first("Book the ballroom");
    expect(document.title).toBe("Spring LAN");
    // He tightened the rule: the pass ends, and the page's next read of the project is refused.
    vi.stubGlobal("fetch", async () => answer(401, who));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await gate()).toBeTruthy();
    expect(screen.queryByText("Book the ballroom")).toBeNull();
    // The tab stops naming the item with the page.
    expect(document.title).toBe("Docket");
    expect(localStorage.getItem("tc-guest-pass:L1")).toBe("pass-1");
  });
});

describe("a tab come back from a sign-in somewhere else", () => {
  const STATE = "S".repeat(43);
  const SECRET = "k".repeat(43);
  const who = { error: "who", gate: { kind: "domain", domains: ["purdue.edu"] }, ways: ["code", "google"], owner: "Landon Hale" };
  const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
  /** The host: the sign-in's finish answers `done`; the link opens for `pass-9` alone. */
  const host = (done: unknown) => {
    const asks: { path: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      asks.push({ path, body });
      if (path.endsWith("/who/finish")) return answer(200, body.ticket ? { state: "ok", pass: "pass-9" } : done);
      if (body.pass !== "pass-9") return answer(401, who);
      return answer(200, { kind: "project", role: "view", name: "Dana Lee", title: "Spring LAN", owner: "Landon Hale", expiresAt: UNTIL, me: "guest:L1.p7", projection: service.now });
    });
    return asks;
  };
  /** The provider sent the tab back: the callback's address, with or without what this tab stashed when it left. */
  const arrive = (query: string, stashed = true, at = Date.now()) => {
    if (stashed) sessionStorage.setItem(`tc-guest-signin:${STATE}`, JSON.stringify({ id: "L1", secret: SECRET, hash: `#k=${SECRET}`, at }));
    window.history.pushState(null, "", `/g/auth/callback${query}`);
  };
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetArrival();
  });
  afterEach(() => forgetArrival());
  const gate = () => screen.findByText("Landon Hale shared this with certain people.", {}, { timeout: 8000 });

  it("is back at its link, finishes the sign-in with the state and the provider's code, and opens with the pass it earned", async () => {
    const asks = host({ state: "ok", pass: "pass-9" });
    arrive(`?state=${STATE}&code=4%2Fabc&scope=openid`);
    render(<GuestApp />);
    expect(await first("Book the ballroom")).toBeTruthy();
    // The address is the link's own again: the code and the state are in no address, and a reload opens with the pass.
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(`/g/L1#k=${SECRET}`);
    expect(asks.map((a) => a.path)).toEqual(["/g/L1/who/finish", "/g/L1/open"]);
    expect(asks[0]!.body).toEqual({ secret: SECRET, state: STATE, code: "4/abc" });
    expect(asks[1]!.body).toEqual({ secret: SECRET, pass: "pass-9" });
    expect(localStorage.getItem("tc-guest-pass:L1")).toBe("pass-9");
    expect(sessionStorage.length).toBe(0);
  });

  it("a callback with no stash in this tab says Open the link again, and asks the host nothing", async () => {
    const asks = host({ state: "ok", pass: "pass-9" });
    arrive(`?state=${STATE}&code=4%2Fabc`, false);
    render(<GuestApp />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Open the link again");
    expect(screen.getByText("This sign-in was started in another browser or tab. Open the link you were sent and sign in from there.")).toBeTruthy();
    expect(asks).toEqual([]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(localStorage.getItem("tc-guest-pass:L1")).toBeNull();
  });

  it("an account that proves nothing meets the gate with Use a code instead, the code's form and the sign-in press under it", async () => {
    const asks = host({ state: "unverified" });
    arrive(`?state=${STATE}&code=abc`);
    render(<GuestApp />);
    await gate();
    expect(screen.getByRole("alert").textContent).toBe("That account doesn’t prove its address. Use a code instead.");
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Continue", "Continue with Google"]);
    expect(asks.map((a) => a.path)).toEqual(["/g/L1/who/finish", "/g/L1/open"]);
    expect(location.pathname).toBe("/g/L1");
  });

  it("a guest who cancelled at the provider is back at the gate, and nothing is finished", async () => {
    const asks = host({ state: "ok", pass: "pass-9" });
    arrive(`?state=${STATE}&error=access_denied`);
    render(<GuestApp />);
    await gate();
    expect(screen.getByRole("alert").textContent).toBe("That sign-in didn’t go through. Try again, or use a code instead.");
    expect(asks.map((a) => a.path)).toEqual(["/g/L1/open"]);
  });

  it("a guest who took more than ten minutes at the provider is back at their link's gate to try again, and nothing is finished", async () => {
    const asks = host({ state: "ok", pass: "pass-9" });
    arrive(`?state=${STATE}&code=abc`, true, Date.now() - 11 * 60_000);
    render(<GuestApp />);
    await gate();
    // Their own tab, their own link: never "started in another browser", and the link is not lost.
    expect(screen.getByRole("alert").textContent).toBe("That sign-in didn’t go through. Try again, or use a code instead.");
    expect(screen.queryByText(/Open the link again|another browser or tab/)).toBeNull();
    expect(`${location.pathname}${location.hash}`).toBe(`/g/L1#k=${SECRET}`);
    expect(asks.map((a) => a.path)).toEqual(["/g/L1/open"]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Continue", "Continue with Google"]);
    expect(sessionStorage.length).toBe(0);
  });

  it("an account whose name the link cannot take is asked for a name alone, and opens with it", async () => {
    const asks = host({ state: "name", ticket: "T".repeat(43) });
    arrive(`?state=${STATE}&code=abc`);
    render(<GuestApp />);
    await gate();
    expect(screen.getByRole("alert").textContent).toBe("That name is in use here.");
    expect(screen.queryByLabelText("Email")).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dana Lee" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    expect(await first("Book the ballroom")).toBeTruthy();
    expect(asks.at(-2)).toEqual({ path: "/g/L1/who/finish", body: { secret: SECRET, ticket: "T".repeat(43), name: "Dana Lee" } });
    expect(asks.at(-1)!.body).toEqual({ secret: SECRET, pass: "pass-9" });
  });

  it("a removed person and a full link are told so, and a press on a sign-in keeps the tab's place before it leaves", async () => {
    host({ state: "removed" });
    arrive(`?state=${STATE}&code=abc`);
    render(<GuestApp />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("You no longer have access to this");
    cleanup();
    forgetArrival();
    host({ state: "full" });
    arrive(`?state=${STATE}&code=abc`);
    render(<GuestApp />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("This link is full");
    cleanup();
    forgetArrival();
    // Leaving: the stash is written under the state the host gave, then the browser is sent to the provider's address.
    sessionStorage.clear();
    window.history.pushState(null, "", `/g/L1#k=${SECRET}`);
    const went: string[] = [];
    const leave = tab.leave;
    tab.leave = (url) => void went.push(url);
    vi.stubGlobal("fetch", async (url: string) => (new URL(url).pathname.endsWith("/who/start") ? answer(200, { url: "https://accounts.google.com/o/oauth2/v2/auth?state=N", state: "N".repeat(43) }) : answer(401, who)));
    render(<GuestApp />);
    await gate();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Continue with Google" })));
    expect(went).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?state=N"]);
    expect(JSON.parse(sessionStorage.getItem(`tc-guest-signin:${"N".repeat(43)}`)!)).toMatchObject({ id: "L1", secret: SECRET, hash: `#k=${SECRET}` });
    tab.leave = leave;
  });
});
