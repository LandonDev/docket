// @vitest-environment jsdom
/**
 * The guests pillar in the renderer: the Share sheet against a
 * fake host (the box answering for another host), the held request's view,
 * the audit list, and what a guest may write into a document as the owner's
 * own editor shows it: a `javascript:` link and a hostile paste.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const NOW = Date.UTC(2026, 10, 23, 17);
import { DocumentEditor, EditorAdaptersProvider, EditorKitProvider, type AnyEditor } from "work-kit/editor";
import type { GuestLinkRow, GuestPersonRow } from "@shared/contract-work-guests";
import type { HeldItem } from "@shared/work";

const NAMES: Record<string, string> = { box: "The box", win: "Windows PC" };
const calls = vi.hoisted(() => ({ list: [] as { env: string; method: string; params: Record<string, unknown> }[], links: [] as unknown[], failOnce: false, down: new Set<string>(), downWords: {} as Record<string, string>, revokeGate: null as Promise<void> | null, revokeRefusal: null as string | null, listGate: null as Promise<void> | null, itemGate: null as Promise<void> | null, pages: {} as Record<string, string>, homes: {} as Record<string, string>, addressDown: 0, opened: [] as string[], addressGate: null as Promise<void> | null, createRefusal: null as string | null, accessRefusal: null as string | null, accessGate: null as Promise<void> | null, personGate: null as Promise<void> | null, personRefusal: null as string | null }));
vi.mock("../../lib/connection", async (original) => {
  const linkOf = (env: string) => ({
    environmentId: env,
    connected: true,
    onPush: () => () => undefined,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      calls.list.push({ env, method, params });
      if (method === "work.guests.list" && calls.listGate) await calls.listGate;
      if (method === "work.guests.forItem" && calls.itemGate) await calls.itemGate;
      if (calls.down.has(env)) throw new Error(calls.downWords[env] ?? "The host did not answer");
      // The Mac does not serve LifeOS's documents: it names the box, as the host does.
      if (env === "mac") throw new Error("served elsewhere: box");
      if (calls.failOnce && method === "work.guests.forItem") {
        calls.failOnce = false;
        throw new Error("LifeOS did not answer");
      }
      if (method === "work.office.live.address" && calls.addressGate) await calls.addressGate;
      if (method === "work.office.live.address" && calls.addressDown > 0) {
        calls.addressDown -= 1;
        throw new Error("The host did not answer");
      }
      if (method === "work.office.live.address") {
        const path = (params.ref as { path: string }).path;
        return { address: calls.pages[path] ?? null, app: null, ...(calls.homes[path] ? { home: calls.homes[path] } : {}) };
      }
      if (method === "work.guests.forItem" || method === "work.guests.list") return calls.links;
      if (method === "work.guests.create" && calls.createRefusal) throw new Error(calls.createRefusal);
      if (method === "work.guests.setAccess") {
        if (calls.accessGate) await calls.accessGate;
        if (calls.accessRefusal) throw new Error(calls.accessRefusal);
        return { ok: true };
      }
      if (method === "work.guests.removePerson" || method === "work.guests.allowPerson") {
        if (calls.personGate) await calls.personGate;
        if (calls.personRefusal) throw new Error(calls.personRefusal);
        return { ok: true };
      }
      if (method === "work.guests.create")
        return { link: { ...LINK, name: params.name, role: params.role, expiresAt: params.expiresAt, ...(params.access ? { access: params.access } : {}) }, url: "https://tempcode.landonhale.com/g/abc#k=secret" };
      if (method === "work.guests.revoke") {
        if (calls.revokeGate) await calls.revokeGate;
        if (calls.revokeRefusal) throw new Error(calls.revokeRefusal);
        return { ok: true };
      }
      if (method === "work.guests.setRole") return { ok: true };
      if (method === "work.guests.setDownloads") return { ok: true };
      if (method === "work.guests.rekey") return { url: "https://tempcode.landonhale.com/g/new#k=secret" };
      throw new Error(`unexpected ${method}`);
    },
  });
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf, onLink: () => () => undefined, environment: (id: string) => (NAMES[id] ? { id, name: NAMES[id] } : undefined) } };
});

vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: async (url: string) => void calls.opened.push(url) }));
const confirm = vi.hoisted(() => ({ answer: true, asked: [] as { title: string; body?: string; action: string }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<object>()),
  confirmAction: async (request: { title: string; body?: string; action: string }) => (confirm.asked.push(request), confirm.answer),
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<object>()),
  loadToast: async () => Object.assign((m: string) => void toasts.push(m), { message: (m: string) => void toasts.push(m), error: (m: string) => void toasts.push(`error: ${m}`) }),
}));
const clip = vi.hoisted(() => ({ fail: false }));
vi.mock("../../lib/clipboard", () => ({
  copyText: async () => {
    if (clip.fail) throw new Error("denied");
  },
}));

const LINK: GuestLinkRow = {
  id: "abc",
  name: "Sam Ortiz",
  source: { at: "lifeos", table: "docs", id: "kd1" },
  title: "Run of show",
  role: "edit",
  createdAt: NOW,
  expiresAt: NOW + 5 * 86_400_000,
  revokedAt: null,
  by: "owner",
  lastOpenedAt: null,
  open: 1,
};

beforeEach(() => void vi.setSystemTime(NOW));
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  calls.list.length = 0;
  calls.links = [];
  calls.down.clear();
  calls.downWords = {};
  calls.revokeGate = null;
  calls.addressGate = null;
  calls.revokeRefusal = null;
  calls.createRefusal = null;
  calls.accessRefusal = null;
  calls.accessGate = null;
  calls.personGate = null;
  calls.personRefusal = null;
  calls.itemGate = null;
  calls.pages = {};
  calls.homes = {};
  calls.addressDown = 0;
  calls.opened.length = 0;
  confirm.answer = true;
  confirm.asked.length = 0;
});

describe("Share", () => {
  it("opens one sheet: the item's links from the host that serves it, and a new link shown once", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    render(<ShareButton env="mac" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Sam Ortiz");
    expect(screen.getByRole("dialog", { name: "Share" })).toBeTruthy();
    // Who, what they can do, made, last opened and until when, in one muted comma line: never a run of dots.
    expect(screen.getByText(/^Edit, made \w{3} \d+, in it now, until \w{3} \d+$/)).toBeTruthy();
    // A list's avatar: 24px, as Settings' list draws it.
    expect(document.querySelector("[data-slot=avatar]")!.getAttribute("data-size")).toBe("24");
    // Asked of the Mac, answered by the box.
    expect(calls.list.map((c) => `${c.env}:${c.method}`)).toEqual(["mac:work.guests.forItem", "box:work.guests.forItem"]);
    expect(screen.getByRole("button", { name: "Create link" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    const made = calls.list.find((c) => c.method === "work.guests.create")!;
    expect(made).toMatchObject({ env: "mac", params: { source: { at: "lifeos", table: "docs", id: "kd1" }, title: "Run of show", name: "Dana Lee", role: "comment" } });
    // Thirty days unless he picks.
    expect(Math.round(((made.params.expiresAt as number) - NOW) / 86_400_000)).toBe(30);
    expect(screen.getByText(/shown only now/)).toBeTruthy();
    // The list is read again with the new link; New link brings the form back.
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.guests.forItem").length).toBeGreaterThan(2));
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    expect(await screen.findByRole("textbox", { name: "For" })).toBeTruthy();
  });

  /** Polish 2 council round 1 (R1-C22): in a 400px sheet a row's facts were cut, its end date with them. */
  it("lets a link's facts wrap, so the date it ends is never cut away", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Sam Ortiz");
    const facts = document.querySelector<HTMLElement>("[data-share-link-facts]")!;
    expect(facts.textContent).toMatch(/until \w{3} \d+$/);
    expect(facts.className).not.toContain("truncate");
  });

  it("revokes a link and changes what it can do from the row's menu", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Sam Ortiz");
    fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Can view" }));
    await waitFor(() => expect(calls.list.find((c) => c.method === "work.guests.setRole")?.params).toEqual({ linkId: "abc", role: "view" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sam Ortiz's link" }).hasAttribute("disabled")).toBe(false));
    // A radio row leaves the menu open, as a menu of choices does.
    if (!screen.queryByRole("menuitem", { name: "Revoke…" })) fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    // Revoke asks first, and a No revokes nothing: there is no Undo after (decision 21).
    confirm.answer = false;
    fireEvent.click(await screen.findByRole("menuitem", { name: "Revoke…" }));
    await waitFor(() => expect(confirm.asked.at(-1)).toMatchObject({ title: "Revoke the link?", body: "Sam Ortiz's address stops opening for good.", action: "Revoke" }));
    expect(calls.list.some((c) => c.method === "work.guests.revoke")).toBe(false);
    confirm.answer = true;
    fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Revoke…" }));
    await waitFor(() => expect(calls.list.find((c) => c.method === "work.guests.revoke")?.params).toEqual({ linkId: "abc" }));
  });

  it("shares a TempCode document kept as a file to view, comment or edit, as a LifeOS document: its comments are asked of the computer that has it", async () => {
    const { ShareButton } = await import("./Share");
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    for (const can of ["View", "Comment", "Edit"]) expect(screen.getByRole("button", { name: can })).toBeTruthy();
    expect(calls.list[0]).toMatchObject({ method: "work.guests.forItem", params: { source: { at: "file", host: "box", path: "/w/Plan.tcdoc" } } });
  });

  it("offers a sheet view or edit only; a Word file and a mail's attachment say what to do instead or draw nothing", async () => {
    const { ShareButton } = await import("./Share");
    const { container, unmount } = render(<ShareButton env="box" source={{ at: "mail", threadId: "t", messageId: "m", partId: "p", name: "a.docx" }} kind="document" title="a" />);
    expect(container.innerHTML).toBe("");
    unmount();
    const word = render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/x/Letter.docx" }} kind="document" title="Letter" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText("Guest links open Docket documents. Share this file from where it lives.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "For" })).toBeNull();
    expect(calls.list).toEqual([]);
    word.unmount();
    render(<ShareButton env="box" source={{ at: "lifeos", table: "sheets", id: "ks1" }} kind="sheet" title="Budget" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("is its bones until the host answers for the item: never a form it then refuses", async () => {
    const { ShareButton } = await import("./Share");
    let answer!: () => void;
    calls.itemGate = new Promise<void>((done) => (answer = done));
    calls.down.add("box");
    calls.downWords = { box: "This file is in a place others open. Share it from there." };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    // The bones are the form itself at rest, unseen and inert: no field he can type in.
    await waitFor(() => expect(document.querySelector("[skullet-loading] [data-share-bones]")).toBeTruthy());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Create link" }).hasAttribute("disabled")).toBe(true);
    await act(async () => answer());
    expect(await screen.findByText("This file is in a place others open. Share it from there.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(document.querySelector("[data-share-bones]")).toBeNull());
  });

  it("reads Share in Teams on a library's file whose page the host knows, and opens that page; no guest link is asked", async () => {
    const { ShareButton } = await import("./Share");
    const page = "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1";
    calls.pages = { "/w/Plan.tcdoc": page };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Share in Teams" }));
    expect(calls.opened).toEqual([page]);
    expect(calls.list.map((c) => c.method)).toEqual(["work.office.live.address"]);
    expect(calls.list[0]!.params).toEqual({ workspaceId: "w1", ref: { at: "file", host: "box", path: "/w/Plan.tcdoc" } });
    cleanup();
    // His own OneDrive's page reads OneDrive; a file with no page keeps the Share sheet.
    calls.pages = { "/w/Mine.xlsx": "https://purdue0-my.sharepoint.com/personal/l/Documents/Mine.xlsx?web=1" };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Mine.xlsx" }} kind="sheet" title="Mine" workspaceId="w1" />);
    expect(await screen.findByRole("button", { name: "Share in OneDrive" })).toBeTruthy();
    cleanup();
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Notes.tcdoc" }} kind="document" title="Notes" workspaceId="w1" />);
    expect(await screen.findByRole("button", { name: "Share" })).toBeTruthy();
  });

  it("draws Share at once while the host is asked for the file's page, then reads Share in Teams", async () => {
    const { ShareButton } = await import("./Share");
    let answer!: () => void;
    calls.addressGate = new Promise((r) => (answer = r));
    calls.pages = { "/w/Plan.tcdoc": "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1" };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    await act(async () => answer());
    expect(await screen.findByRole("button", { name: "Share in Teams" })).toBeTruthy();
    calls.addressGate = null;
  });

  it("greys Share in Teams on a library's file whose page the host knows none of, saying where to share it; no sheet that only says no", async () => {
    const { ShareButton } = await import("./Share");
    calls.homes = { "/cloud/General/Plan.docx": "Teams" };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/cloud/General/Plan.docx" }} kind="document" title="Plan" workspaceId="w1" />);
    const greyed = await screen.findByRole("button", { name: "Share in Teams" });
    expect(greyed.hasAttribute("disabled")).toBe(true);
    expect(document.querySelector("[data-share-refused]")?.getAttribute("aria-description")).toBe("Share it from Teams.");
    calls.homes = {};
  });

  it("says where to share a library's file whose page the host knows none of, on File → Share… and on a held press", async () => {
    // Council r5 (Opus 3): the menu's Share… did nothing once the button was greyed, and a held press answered home said nothing.
    const { ShareButton } = await import("./Share");
    const { openShare } = await import("./sharePort");
    let answer!: () => void;
    calls.addressGate = new Promise((r) => (answer = r));
    calls.homes = { "/cloud/General/Plan.docx": "Teams" };
    toasts.length = 0;
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/cloud/General/Plan.docx" }} kind="document" title="Plan" itemId="item9" workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await act(async () => answer());
    await waitFor(() => expect(toasts).toEqual(["Share it from Teams."]));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openShare("item9"));
    await waitFor(() => expect(toasts).toEqual(["Share it from Teams.", "Share it from Teams."]));
    expect(calls.opened).toEqual([]);
    calls.addressGate = null;
    calls.homes = {};
  });

  it("holds a press made while the page is asked for, and acts on the answer: the page opens, never the sheet", async () => {
    const { ShareButton } = await import("./Share");
    let answer!: () => void;
    calls.addressGate = new Promise((r) => (answer = r));
    const page = "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1";
    calls.pages = { "/w/Plan.tcdoc": page };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await act(async () => answer());
    await waitFor(() => expect(calls.opened).toEqual([page]));
    expect(screen.queryByRole("dialog")).toBeNull();
    calls.addressGate = null;
  });

  it("shows a held press as the button busy until the answer comes", async () => {
    // Council r4 (Opus 4): the button showed nothing while the press waited.
    const { ShareButton } = await import("./Share");
    let answer!: () => void;
    calls.addressGate = new Promise((r) => (answer = r));
    const page = "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1";
    calls.pages = { "/w/Plan.tcdoc": page };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    const share = screen.getByRole("button", { name: "Share" });
    expect(share.querySelector('[data-slot="spinner"]')).toBeNull();
    fireEvent.click(share);
    expect(share.getAttribute("aria-busy")).toBe("true");
    expect(share.querySelector('[data-slot="spinner"]')).toBeTruthy();
    await act(async () => answer());
    await waitFor(() => expect(calls.opened).toEqual([page]));
    calls.addressGate = null;
  });

  it("holds File → Share… and More made while the page is asked for as the button's own press: the page opens", async () => {
    // Council r4 (Sol 5): the menu's press opened the sheet path and never waited for the answer.
    const { ShareButton } = await import("./Share");
    const { openShare } = await import("./sharePort");
    let answer!: () => void;
    calls.addressGate = new Promise((r) => (answer = r));
    const page = "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1";
    calls.pages = { "/w/Plan.tcdoc": page };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" itemId="item7" workspaceId="w1" />);
    act(() => openShare("item7"));
    expect(screen.getByRole("button", { name: "Share" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => answer());
    await waitFor(() => expect(calls.opened).toEqual([page]));
    expect(screen.queryByRole("dialog")).toBeNull();
    calls.addressGate = null;
  });

  it("asks again on a press after a lost answer, so one drop never leaves Share on the sheet", async () => {
    const { ShareButton } = await import("./Share");
    const page = "https://purdue0.sharepoint.com/sites/Esports/Shared%20Documents/General/Plan.docx?web=1";
    calls.pages = { "/w/Plan.tcdoc": page };
    calls.addressDown = 1;
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.office.live.address")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(calls.opened).toEqual([page]));
    expect(calls.list.filter((c) => c.method === "work.office.live.address")).toHaveLength(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the sheet when the press's own ask is lost too, so a press never comes to nothing", async () => {
    const { ShareButton } = await import("./Share");
    calls.pages = {};
    calls.addressDown = 2;
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.office.live.address")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(calls.list.filter((c) => c.method === "work.office.live.address")).toHaveLength(2);
  });

  it("opens the sheet for a press made while the first ask is out, when that ask is lost", async () => {
    const { ShareButton } = await import("./Share");
    calls.pages = {};
    let release = (): void => {};
    calls.addressGate = new Promise((r) => (release = r));
    calls.addressDown = 1;
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" workspaceId="w1" />);
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.office.live.address")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    calls.addressGate = null;
    release();
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("keeps only a real answer for a file's page: a lost one is asked again, never kept as none", async () => {
    const { filePageOf } = await import("./api");
    const src = { at: "file" as const, host: "box", path: "/w/Plan.docx" };
    expect(await filePageOf("box", "w1", src)).toBeNull();
    calls.down.add("box");
    expect(await filePageOf("box", "w1", src)).toBeUndefined();
  });

  it("forgets a new link's address once that link is revoked, so it cannot be copied after", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "For" }), { target: { value: "Sam Ortiz" } });
    calls.links = [LINK];
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    fireEvent.click(await screen.findByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Revoke…" }));
    await waitFor(() => expect(screen.queryByText("https://tempcode.landonhale.com/g/abc#k=secret")).toBeNull());
    expect(await screen.findByRole("textbox", { name: "For" })).toBeTruthy();
  });

  it("calls a document kept for a Teams file the Teams file opened here, never a copy", async () => {
    const { SHARE_REFUSALS } = await import("@shared/work/guestRoles");
    expect(SHARE_REFUSALS.teamsCopy).not.toMatch(/copy/i);
    expect(SHARE_REFUSALS.teamsCopy).toContain("Share it from Teams");
  });

  it("says a host's refusal of a file as the sheet's one line, not as a failure", async () => {
    const { ShareButton } = await import("./Share");
    calls.down.add("box");
    calls.downWords = { box: "Guests reach files on the box only. Keep this file in a workspace on the box to share it." };
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText("Guests reach files on the box only. Keep this file in a workspace on the box to share it.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "For" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("starts a Purdue job's link on anyone at purdue.edu, and says beside Create link what the rule as chosen lets out", async () => {
    const { ShareButton } = await import("./Share");
    const { purdueLine } = await import("@shared/work/guestAccess");
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" purdue />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    expect(screen.getByRole("combobox", { name: "Who can open" }).textContent).toBe("Anyone at");
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    const inside = purdueLine({ kind: "domain", domains: ["purdue.edu"] });
    expect(inside).toContain("A mailed code is not Purdue's sign-in.");
    expect(screen.getByText(inside).closest("form")).toBeTruthy();
    // Another domain beside it shares outside Purdue, and the line says so at once.
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu, acme.com" } });
    expect(screen.getByText("Purdue's data: this shares it outside Purdue.").closest("form")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu" } });
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
    // Downloads start off in a Purdue job; he may turn one on for this link.
    const pressed = () => ["Word", "PDF", "Markdown"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true");
    expect(pressed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu, acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    const made = calls.list.filter((c) => c.method === "work.guests.create").at(-1)!.params;
    expect(made.access).toEqual({ kind: "domain", domains: ["purdue.edu", "acme.com"] });
    expect(made.downloads).toEqual(["pdf"]);
    // New link starts where the sheet did: purdue.edu, and no downloads.
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    expect((await screen.findByRole("combobox", { name: "Who can open" })).textContent).toBe("Anyone at");
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    expect(pressed()).toEqual([]);
  });

  it("starts as Purdue's when the item's links say its job is Purdue's, though the caller did not", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [{ ...LINK, sector: "purdue" }];
    render(<ShareButton env="box" source={{ at: "file", host: "box", path: "/w/Plan.tcdoc" }} kind="document" title="Plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Who can open" }).textContent).toBe("Anyone at"));
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    expect(["Word", "PDF", "Markdown"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true")).toEqual([]);
    expect(screen.getByText(/^Purdue's data: anyone who can read a purdue\.edu mailbox can open this\./).closest("form")).toBeTruthy();
  });

  it("moves only what he left when the job turns out Purdue's after the sheet opened", async () => {
    const { ShareButton } = await import("./Share");
    const source = { at: "file", host: "box", path: "/w/Plan.tcdoc" } as const;
    const shown = render(<ShareButton env="box" source={source} kind="document" title="Plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    const pressed = () => ["Word", "PDF", "Markdown"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true");
    // He picks the downloads alone; the rule he leaves.
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    const picked = pressed();
    shown.rerender(<ShareButton env="box" source={source} kind="document" title="Plan" purdue />);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Who can open" }).textContent).toBe("Anyone at"));
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    expect(pressed()).toEqual(picked);
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    const made = calls.list.filter((c) => c.method === "work.guests.create").at(-1)!.params;
    expect(made.access).toEqual({ kind: "domain", domains: ["purdue.edu"] });
  });

  it("starts New link fresh after Replace address too, not on the draft he left", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" purdue />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Sam Ortiz");
    const pressed = () => ["Word", "PDF", "Markdown"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true");
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "acme.com" } });
    confirm.answer = true;
    await pickLink("Replace address…");
    await screen.findByText("https://tempcode.landonhale.com/g/new#k=secret");
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    expect((await screen.findByRole("combobox", { name: "Who can open" })).textContent).toBe("Anyone at");
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    expect(pressed()).toEqual([]);
  });

  it("opens from File → Share… or More through the item's own button", async () => {
    const { ShareButton } = await import("./Share");
    const { openShare } = await import("./sharePort");
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" itemId="item1" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    openShare("other");
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openShare("item1"));
    expect(await screen.findByRole("dialog", { name: "Share" })).toBeTruthy();
  });

  it("says a list that did not load with Retry, which asks again", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    calls.failOnce = true;
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("LifeOS did not answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Sam Ortiz");
    expect(screen.queryByText("LifeOS did not answer")).toBeNull();
  });

  it("says a raw failure of the sheet's read in his words, never the method", async () => {
    const { ShareButton } = await import("./Share");
    calls.down.add("box");
    calls.downWords = { box: "work.guests.forItem: no answer from the link" };
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText("The box could not list the guest links.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("work.guests");
  });

  it("keeps Retry's row, its focus and the error while it asks, busy, and takes no second press", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    calls.failOnce = true;
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("LifeOS did not answer");
    let open: () => void = () => {};
    calls.itemGate = new Promise((r) => (open = r));
    const reads = () => calls.list.filter((c) => c.method === "work.guests.forItem").length;
    const before = reads();
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    expect(retry.isConnected).toBe(true);
    expect(retry.hasAttribute("disabled")).toBe(true);
    expect(retry.querySelector("[data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(screen.getByText("LifeOS did not answer")).toBeTruthy();
    fireEvent.click(retry);
    expect(reads()).toBe(before + 1);
    calls.itemGate = null;
    await act(async () => open());
    await screen.findByText("Sam Ortiz");
    expect(screen.queryByText("LifeOS did not answer")).toBeNull();
  });
});

describe("Share: what the guest can download", () => {
  afterEach(() => localStorage.clear());
  const pressed = () => ["Word", "PDF", "Markdown"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true");
  const openSheet = async (o: { purdue?: boolean; source?: { at: "lifeos"; table: "docs" | "sheets"; id: string } } = {}) => {
    const { ShareButton } = await import("./Share");
    const shown = render(<ShareButton env="box" source={o.source ?? { at: "lifeos", table: "docs", id: "kd1" }} kind={o.source?.table === "sheets" ? "sheet" : "document"} title="Run of show" purdue={o.purdue} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByRole("textbox", { name: "For" });
    return shown;
  };
  const create = async () => {
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    return calls.list.filter((c) => c.method === "work.guests.create").at(-1)!.params.downloads;
  };

  it("offers every format of the kind at first, sends what he leaves pressed, and starts the next sheet of that kind with his choice", async () => {
    const first = await openSheet();
    expect(screen.getByRole("group", { name: "Download" })).toBeTruthy();
    expect(pressed()).toEqual(["Word", "PDF", "Markdown"]);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    expect(await create()).toEqual(["docx", "md"]);
    first.unmount();
    await openSheet();
    expect(pressed()).toEqual(["Word", "Markdown"]);
  });

  it("offers a sheet Excel, CSV and PDF, kept apart from a document's choice", async () => {
    localStorage.setItem("tc-share-downloads:doc", "[]");
    await openSheet({ source: { at: "lifeos", table: "sheets", id: "ks1" } });
    const sheet = ["Excel", "CSV", "PDF"].filter((f) => screen.getByRole("button", { name: f }).getAttribute("aria-pressed") === "true");
    expect(sheet).toEqual(["Excel", "CSV", "PDF"]);
    expect(screen.queryByRole("button", { name: "Word" })).toBeNull();
    expect(await create()).toEqual(["xlsx", "csv", "pdf"]);
  });

  it("starts a Purdue workspace's link with none, whatever he chose for other jobs, and keeps his Purdue choice to that link", async () => {
    localStorage.setItem("tc-share-downloads:doc", JSON.stringify(["docx", "pdf", "md"]));
    await openSheet({ purdue: true });
    expect(pressed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    expect(await create()).toEqual(["pdf"]);
    expect(localStorage.getItem("tc-share-downloads:doc")).toBe(JSON.stringify(["docx", "pdf", "md"]));
  });

  it("changes a live link's downloads from its menu, and says its last download in its facts", async () => {
    calls.links = [{ ...LINK, downloads: ["docx", "md"], lastDownload: { format: "pdf", at: NOW - 86_400_000 } }];
    await openSheet();
    expect(screen.getByText(/^Edit, made \w{3} \d+, in it now, downloaded as PDF \w{3} \d+, until \w{3} \d+$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    expect((await screen.findByRole("menuitemcheckbox", { name: "Word" })).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemcheckbox", { name: "PDF" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "PDF" }));
    await waitFor(() => expect(calls.list.find((c) => c.method === "work.guests.setDownloads")?.params).toEqual({ linkId: "abc", downloads: ["docx", "pdf", "md"] }));
  });

  it("draws no Download row for a project, whose link takes none", async () => {
    const { linkFacts } = await import("./api");
    const { default: ShareSheet } = await import("./ShareSheet");
    render(<ShareSheet env="box" target={{ source: { at: "lifeos", table: "projects", id: "kp1" } }} title="Spring LAN" onClose={() => {}} />);
    await screen.findByRole("textbox", { name: "For" });
    expect(screen.queryByRole("group", { name: "Download" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(calls.list.some((c) => c.method === "work.guests.create")).toBe(true));
    expect(calls.list.find((c) => c.method === "work.guests.create")!.params).not.toHaveProperty("downloads");
    // A link from an older host has no downloads: its facts are as before.
    expect(linkFacts({ ...LINK, open: 0 })).not.toContain("downloaded");
  });
});

describe("Share: who can open", () => {
  const choose = async (name: string, within_: HTMLElement = document.body) => {
    await act(async () => fireEvent.click(within(within_).getByRole("combobox", { name: "Who can open" })));
    const option = await screen.findByRole("option", { name });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
    });
  };
  const openSheet = async (links: GuestLinkRow[] = []) => {
    const { ShareButton } = await import("./Share");
    calls.links = links;
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "For" }), { target: { value: "Dana Lee" } });
  };
  const created = () => calls.list.filter((c) => c.method === "work.guests.create");
  const press = () => fireEvent.click(screen.getByRole("button", { name: "Create link" }));

  it("is a row between For and Can with three choices, anyone with the link first, and a field only under a rule", async () => {
    await openSheet();
    const rows = [...document.querySelectorAll("[data-share-sheet] form [data-slot=dialog-field], [data-share-sheet] form [data-slot=dialog-field-row]")].map((row) => row.querySelector("label, [data-slot=item-title]")!.textContent);
    expect(rows).toEqual(["For", "Who can open", "Can", "Download", "Ends"]);
    const choice = screen.getByRole("combobox", { name: "Who can open" });
    expect(choice.textContent).toBe("Anyone with the link");
    expect(document.querySelector("[data-who-field]")).toBeNull();
    await act(async () => fireEvent.click(choice));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Anyone with the link", "These people", "Anyone at"]);
  });

  it("sends no access for anyone with the link, as a link always was made, and the address says no rule", async () => {
    await openSheet();
    press();
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    expect(created()[0].params).not.toHaveProperty("access");
    expect(screen.getByText(/shown only now/).textContent).toMatch(/^Dana Lee can view until [\w, ]+\. This address is shown only now\.$/);
  });

  it("sends these people's emails as they are kept, and the made address says who it opens for, with no way of proving named", async () => {
    await openSheet();
    await choose("These people");
    fireEvent.change(screen.getByRole("textbox", { name: "Emails" }), { target: { value: "Ken@Acme.com; dana@acme.com, ken@acme.com" } });
    press();
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    expect(created()[0].params.access).toEqual({ kind: "emails", emails: ["ken@acme.com", "dana@acme.com"] });
    expect(screen.getByText(/shown only now/).textContent).toContain(". Opens for 2 people, once they prove their address. This address is shown only now.");
    // New link starts again on anyone with the link.
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    expect((await screen.findByRole("combobox", { name: "Who can open" })).textContent).toBe("Anyone with the link");
  });

  it("sends anyone at a domain, typed with or without its @", async () => {
    await openSheet();
    await choose("Anyone at");
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "@Purdue.edu" } });
    press();
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    expect(created()[0].params.access).toEqual({ kind: "domain", domains: ["purdue.edu"] });
    expect(screen.getByText(/shown only now/).textContent).toContain("Opens for anyone at purdue.edu, once they prove their address.");
  });

  it("beside the address it just made, says the rule its row now has, once the row has read again", async () => {
    await openSheet();
    await choose("Anyone at");
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu" } });
    calls.links = [{ ...LINK, access: { kind: "domain", domains: ["purdue.edu"] } }];
    press();
    await screen.findByText("https://tempcode.landonhale.com/g/abc#k=secret");
    expect(screen.getByText(/shown only now/).textContent).toContain("once they prove their address");
    // He opens it to anyone from its row while the address is still on screen: the line under Copy follows.
    calls.links = [{ ...LINK, access: { kind: "anyone" } }];
    fireEvent.click(await screen.findByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Who can open…" }));
    const dialog = await screen.findByRole("dialog", { name: "Who can open" });
    await choose("Anyone with the link", dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText(/shown only now/).textContent).not.toContain("mailed code"));
    expect(screen.getByText("https://tempcode.landonhale.com/g/abc#k=secret")).toBeTruthy();
  });

  it("says what is wrong with the rule under its field, in guestAccess's words, and makes no link until it stands", async () => {
    await openSheet();
    await choose("Anyone at");
    // Nothing is said while he is still choosing.
    expect(document.querySelector("[data-who-error]")).toBeNull();
    press();
    expect((await screen.findByText("Name a domain.")).id).toBe(screen.getByRole("textbox", { name: "Domains" }).getAttribute("aria-describedby"));
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "gmail.com" } });
    expect(screen.getByText("A domain rule needs an organisation’s domain.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Domains" }).getAttribute("aria-invalid")).toBe("true");
    press();
    expect(created()).toHaveLength(0);
    await choose("These people");
    fireEvent.change(screen.getByRole("textbox", { name: "Emails" }), { target: { value: "ken@" } });
    expect(screen.getByText("ken@ is not an email address.")).toBeTruthy();
    // What he typed for the domain is kept while he changes his mind.
    await choose("Anyone at");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Domains" }).value).toBe("gmail.com");
  });

  it("says a bad address once he leaves the field, and tidies a good list as it is kept", async () => {
    await openSheet();
    await choose("These people");
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Emails" });
    fireEvent.change(field, { target: { value: "Ken@Acme.com  ken@acme.com" } });
    fireEvent.blur(field);
    expect(field.value).toBe("ken@acme.com");
    expect(document.querySelector("[data-who-error]")).toBeNull();
    fireEvent.change(field, { target: { value: "ken" } });
    fireEvent.blur(field);
    expect(screen.getByText("ken is not an email address.")).toBeTruthy();
  });

  it("says the host's refusal where a failed Create is said, the form and what he typed still there", async () => {
    const { GATE_WORDS } = await import("@shared/work/guestAccess");
    calls.createRefusal = GATE_WORDS.noWay;
    await openSheet();
    await choose("Anyone at");
    fireEvent.change(screen.getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu" } });
    press();
    expect(await screen.findByText("This computer cannot mail a code yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Domains" }).value).toBe("purdue.edu");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "For" }).value).toBe("Dana Lee");
  });

  it("says a link's rule in its facts, and a link with no rule reads as it always did", async () => {
    const { linkFacts } = await import("./api");
    const { madeClause } = await import("./Share");
    const at = { ...LINK, open: 0 };
    expect(linkFacts({ ...at, access: { kind: "domain", domains: ["purdue.edu"] } })).toMatch(/^Edit, anyone at purdue\.edu, made \w{3} \d+, not opened yet, until \w{3} \d+$/);
    expect(linkFacts({ ...at, access: { kind: "emails", emails: ["a@acme.com", "b@acme.com", "c@acme.com"] } }, { item: true })).toMatch(/^Edit, Run of show, 3 people, made /);
    expect(linkFacts({ ...at, access: { kind: "emails", emails: ["ken@acme.com"] } })).toMatch(/^Edit, ken@acme\.com, made /);
    expect(linkFacts(at)).toMatch(/^Edit, made \w{3} \d+, not opened yet, until \w{3} \d+$/);
    expect(linkFacts({ ...at, access: { kind: "anyone" } })).toBe(linkFacts(at));
    expect(madeClause({ kind: "domain", domains: ["purdue.edu", "cosmicgames.com"] })).toBe("Opens for anyone at purdue.edu or cosmicgames.com, once they prove their address.");
    expect(madeClause({ kind: "emails", emails: ["ken@acme.com"] })).toBe("Opens for ken@acme.com, once they prove their address.");
  });

  it("changes a made link's rule from its menu, in a dialog on that link: Save asks the host, spins, and the row reads again", async () => {
    await openSheet([{ ...LINK, access: { kind: "emails", emails: ["ken@acme.com"] } }]);
    await screen.findByText(/^Edit, ken@acme\.com, made/);
    fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Who can open…" }));
    const dialog = await screen.findByRole("dialog", { name: "Who can open" });
    expect(within(dialog).getByText("Link for Sam Ortiz")).toBeTruthy();
    // The rule as it stands, in the same control.
    expect(within(dialog).getByRole("combobox", { name: "Who can open" }).textContent).toBe("These people");
    const field = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Emails" });
    expect(field.value).toBe("ken@acme.com");
    // A rule that cannot stand is said, and nothing is asked.
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Name at least one email.")).toBeTruthy();
    expect(calls.list.some((c) => c.method === "work.guests.setAccess")).toBe(false);
    fireEvent.change(field, { target: { value: "ken@acme.com, dana@acme.com" } });
    let open!: () => void;
    calls.accessGate = new Promise<void>((resolve) => (open = resolve));
    const reads = calls.list.filter((c) => c.method === "work.guests.forItem").length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.list.find((c) => c.method === "work.guests.setAccess")).toMatchObject({ env: "box", params: { linkId: "abc", access: { kind: "emails", emails: ["ken@acme.com", "dana@acme.com"] } } }));
    // While the host is asked: Save busy, Cancel waiting.
    expect(within(dialog).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    await act(async () => open());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Who can open" })).toBeNull());
    expect(calls.list.filter((c) => c.method === "work.guests.forItem").length).toBeGreaterThan(reads);
  });

  it("opens a link to anyone again, keeps the host's refusal in the dialog, and asks nothing for a rule left as it was", async () => {
    await openSheet([{ ...LINK, access: { kind: "domain", domains: ["purdue.edu"] } }]);
    const ask = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Sam Ortiz's link" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Who can open…" }));
      return screen.findByRole("dialog", { name: "Who can open" });
    };
    let dialog = await ask();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Who can open" })).toBeNull());
    expect(calls.list.some((c) => c.method === "work.guests.setAccess")).toBe(false);
    dialog = await ask();
    await choose("Anyone with the link", dialog);
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    calls.accessRefusal = "This computer cannot mail a code yet.";
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("This computer cannot mail a code yet.")).toBeTruthy();
    calls.accessRefusal = null;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.guests.setAccess").at(-1)?.params).toEqual({ linkId: "abc", access: { kind: "anyone" } }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Who can open" })).toBeNull());
  });
});

describe("People", () => {
  const person = (id: string, name: string, more: Partial<GuestPersonRow> = {}): GuestPersonRow => ({ id, name, email: `${name.split(" ")[0]!.toLowerCase()}@acme.com`, via: "code", provedAt: NOW - 3 * 86_400_000, lastSeenAt: null, open: 0, removedAt: null, ...more });
  const PEOPLE = [person("p0", "Rae Diaz", { removedAt: NOW - 86_400_000 }), person("p1", "Ken Adams", { lastSeenAt: NOW - 2 * 86_400_000 }), person("p2", "Dana Lee", { open: 1, lastSeenAt: NOW }), person("p3", "Pat Moss")];
  const GATED: GuestLinkRow = { ...LINK, access: { kind: "domain", domains: ["acme.com"] }, people: PEOPLE, peopleCount: 3 };
  const openPeople = async (links: GuestLinkRow[] = [GATED]) => {
    const { ShareButton } = await import("./Share");
    calls.links = links;
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "People…" }));
    return screen.findByRole("dialog", { name: "People" });
  };
  const asked = (method: string) => calls.list.filter((c) => c.method === method);

  it("draws a row a person: the name, then the email and when they were last in it; the removed last", async () => {
    const dialog = await openPeople();
    expect(within(dialog).getByText("Link for Sam Ortiz")).toBeTruthy();
    // Those who may open it in the host's order, then the removed.
    expect([...dialog.querySelectorAll("[data-person]")].map((row) => row.getAttribute("data-person"))).toEqual(["p1", "p2", "p3", "p0"]);
    expect(within(dialog).getByText("Ken Adams")).toBeTruthy();
    expect(within(dialog).getByText(/^ken@acme\.com, last seen \w{3} \d+:\d\d [AP]M$/)).toBeTruthy();
    expect(within(dialog).getByText("dana@acme.com, in it now")).toBeTruthy();
    expect(within(dialog).getByText("pat@acme.com, not opened yet")).toBeTruthy();
    expect(within(dialog).getByText(/^rae@acme\.com, removed \w{3} \d+$/)).toBeTruthy();
    // Each press is the row's own: Remove for one who may open it, Allow again for a removed one.
    expect(within(dialog).getAllByRole("button", { name: /^Remove / })).toHaveLength(3);
    expect(within(dialog).getByRole("button", { name: "Allow Rae Diaz again" }).textContent).toBe("Allow again");
    const { seenWords } = await import("./PeopleDialog");
    expect(seenWords({ open: 0, lastSeenAt: NOW - 60_000 }, NOW)).toMatch(/^last seen \d+:\d\d [AP]M$/);
  });

  it("a key that may not read people hears their count, with no rows and nothing to press", async () => {
    const dialog = await openPeople([{ ...GATED, people: undefined, peopleCount: 2 }]);
    expect(within(dialog).getByText("2 people proved an email. This device cannot show who.")).toBeTruthy();
    expect(dialog.querySelectorAll("[data-person]")).toHaveLength(0);
    expect(within(dialog).queryByRole("button", { name: /^(Remove|Allow) / })).toBeNull();
  });

  it("stands after Who can open… in a gated link's menu, and a link with no rule has none", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [GATED, { ...LINK, id: "open", name: "Maya Chen" }];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sam Ortiz's link" }));
    await screen.findByRole("menuitem", { name: "People…" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Replace address…", "Who can open…", "People…", "Revoke…"]);
    cleanup();
    calls.links = [{ ...LINK, id: "open", name: "Maya Chen" }];
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(await screen.findByRole("button", { name: "Maya Chen's link" }));
    await screen.findByRole("menuitem", { name: "Who can open…" });
    expect(screen.queryByRole("menuitem", { name: "People…" })).toBeNull();
  });

  it("Remove asks first, then asks the host with the ids, busy on that button, and the list reads again", async () => {
    const dialog = await openPeople();
    confirm.answer = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Ken Adams" }));
    await waitFor(() => expect(confirm.asked.at(-1)).toMatchObject({ title: "Remove Ken Adams?", body: "Ken Adams's pages close now, and ken@acme.com cannot open this link until you allow it again.", action: "Remove" }));
    expect(asked("work.guests.removePerson")).toHaveLength(0);
    confirm.answer = true;
    let open!: () => void;
    calls.personGate = new Promise<void>((resolve) => (open = resolve));
    const reads = asked("work.guests.forItem").length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Ken Adams" }));
    await waitFor(() => expect(asked("work.guests.removePerson")[0]).toMatchObject({ env: "box", params: { linkId: "abc", personId: "p1" } }));
    // While the host is asked no second press is taken, on this row or another, and Done waits.
    expect(within(dialog).getByRole("button", { name: "Remove Ken Adams" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Remove Dana Lee" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Done" }).hasAttribute("disabled")).toBe(true);
    // The host's answer is the row as it now stands: removed, under the others.
    calls.links = [{ ...GATED, people: PEOPLE.map((p) => (p.id === "p1" ? { ...p, removedAt: NOW } : p)) }];
    await act(async () => open());
    await waitFor(() => expect(asked("work.guests.forItem").length).toBeGreaterThan(reads));
    expect(await within(dialog).findByRole("button", { name: "Allow Ken Adams again" })).toBeTruthy();
    expect([...dialog.querySelectorAll("[data-person]")].map((row) => row.getAttribute("data-person"))).toEqual(["p2", "p3", "p0", "p1"]);
  });

  it("says the host's refusal on that person's row, the row and its button still there", async () => {
    const dialog = await openPeople();
    calls.personRefusal = "That link no longer opens anything.";
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Dana Lee" }));
    expect(await within(dialog).findByText("That link no longer opens anything.")).toBeTruthy();
    expect(dialog.querySelector('[data-person="p2"]')!.textContent).toContain("That link no longer opens anything.");
    expect(within(dialog).getByRole("button", { name: "Remove Dana Lee" }).hasAttribute("disabled")).toBe(false);
  });

  it("Allow again asks nothing first and calls allowPerson with the ids", async () => {
    const dialog = await openPeople();
    fireEvent.click(within(dialog).getByRole("button", { name: "Allow Rae Diaz again" }));
    await waitFor(() => expect(asked("work.guests.allowPerson")[0]).toMatchObject({ env: "box", params: { linkId: "abc", personId: "p0" } }));
    expect(confirm.asked).toHaveLength(0);
    expect(asked("work.guests.removePerson")).toHaveLength(0);
  });

  it("says a press that stood but a list that did not read again, holds the old rows from a press, and Retry reads again", async () => {
    const { STALE } = await import("./PeopleDialog");
    const dialog = await openPeople();
    confirm.answer = true;
    calls.failOnce = true;
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Ken Adams" }));
    expect(await within(dialog).findByText(STALE)).toBeTruthy();
    // The rows are as they stood before the press: none of them is pressed until a read brings new ones.
    for (const button of within(dialog).getAllByRole("button", { name: /^(Remove|Allow) / })) expect(button.hasAttribute("disabled")).toBe(true);
    calls.links = [{ ...GATED, people: PEOPLE.map((p) => (p.id === "p1" ? { ...p, removedAt: NOW } : p)) }];
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    expect(await within(dialog).findByRole("button", { name: "Allow Ken Adams again" })).toBeTruthy();
    expect(within(dialog).queryByText(STALE)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Retry" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Remove Dana Lee" }).hasAttribute("disabled")).toBe(false);
  });

  it("a key that may not read people, told none stand under the link now, never hears that nobody ever proved one", async () => {
    const { UNDER_NONE } = await import("./PeopleDialog");
    const dialog = await openPeople([{ ...GATED, people: undefined, peopleCount: 0 }]);
    expect(within(dialog).getByText(UNDER_NONE)).toBeTruthy();
    expect(within(dialog).queryByText(/^No one has/)).toBeNull();
  });

  it("says in one line that nobody has proved an email yet", async () => {
    const dialog = await openPeople([{ ...GATED, people: [], peopleCount: 0 }]);
    expect(within(dialog).getByText("No one has proved an email yet.")).toBeTruthy();
    expect(dialog.querySelector("[data-person]")).toBeNull();
  });

  it("in the list of every link: the Share sheet's menu, Who can open… on a live link and People… under a rule; an ended link shows its people with no buttons", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [GATED, { ...LINK, id: "plain", name: "Maya Chen" }, { ...GATED, id: "old", name: "Events office", revokedAt: NOW - 1000 }, { ...LINK, id: "gone", name: "Old Link", revokedAt: NOW - 1000 }];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    // An ended link with no rule has no menu at all.
    expect(screen.getAllByRole("button", { name: /'s link$/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Sam Ortiz's link", "Maya Chen's link", "Events office's link"]);
    const menu = async (name: string) => {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: `${name}'s link` })));
      await screen.findAllByRole("menuitem");
      return screen.getAllByRole("menuitem").map((item) => item.textContent);
    };
    expect(await menu("Maya Chen")).toEqual(["Replace address…", "Who can open…", "Revoke…"]);
    await act(async () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    expect(await menu("Sam Ortiz")).toEqual(["Replace address…", "Who can open…", "People…", "Revoke…"]);
    await act(async () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    // An ended one: People… alone, and its people to read, with nothing to press but Done.
    expect(await menu("Events office")).toEqual(["People…"]);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "People…" })));
    const dialog = await screen.findByRole("dialog", { name: "People" });
    expect(within(dialog).getByText("Link for Events office")).toBeTruthy();
    expect(dialog.querySelectorAll("[data-person]")).toHaveLength(4);
    expect(within(dialog).queryByRole("button", { name: /^Remove |^Allow / })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("changes a live link's rule from the list of every link, and the list reads again", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [GATED];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Who can open…" })));
    const dialog = await screen.findByRole("dialog", { name: "Who can open" });
    expect(within(dialog).getByRole("combobox", { name: "Who can open" }).textContent).toBe("Anyone at");
    const reads = asked("work.guests.list").length;
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Domains" }), { target: { value: "purdue.edu" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(asked("work.guests.setAccess").at(-1)).toMatchObject({ env: "box", params: { linkId: "abc", access: { kind: "domain", domains: ["purdue.edu"] } } }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Who can open" })).toBeNull());
    await waitFor(() => expect(asked("work.guests.list").length).toBeGreaterThan(reads));
  });
});

describe("a link's facts", () => {
  it("are one comma sentence everywhere, never a run of dots: what they may do where there is a choice, what it is to in a list of every link, made, opened and until; an ended link says when it ended", async () => {
    const { linkFacts } = await import("./api");
    const opened = { ...LINK, open: 0, lastOpenedAt: NOW - 3_600_000 };
    expect(linkFacts(opened)).toMatch(/^Edit, made \w{3} \d+, opened \w{3} \d+ \d+:\d{2}\s?[AP]M, until \w{3} \d+$/);
    expect(linkFacts({ ...LINK, open: 0 }, { item: true })).toMatch(/^Edit, Run of show, made \w{3} \d+, not opened yet, until \w{3} \d+$/);
    expect(linkFacts({ ...LINK, expiresAt: NOW - 1000 })).toMatch(/^Edit, made \w{3} \d+, ended \w{3} \d+$/);
    expect(linkFacts({ ...LINK, revokedAt: NOW - 1000 }, { item: true })).toMatch(/^Edit, Run of show, made \w{3} \d+, revoked \w{3} \d+$/);
    for (const line of [linkFacts(opened), linkFacts(LINK, { item: true })]) expect(line).not.toMatch(/[·|•]/);
  });
});

describe("a project's Share", () => {
  const PROJECT_LINK = { ...LINK, id: "plink", name: "Dana Lee", role: "view" as const, source: { at: "lifeos" as const, table: "projects" as const, id: "kp1" }, title: "Spring LAN", open: 0 };

  it("on the project's bar opens the sheet: its links, and a new one that can only view, asking who and until when", async () => {
    const { ProjectShare } = await import("./Share");
    calls.links = [PROJECT_LINK];
    render(<ProjectShare env="box" project={{ id: "kp1", name: "Spring LAN" }} />);
    const share = screen.getByRole("button", { name: "Share" });
    // One of the bar's quiet 28px verbs.
    expect(share.className.split(/\s+/)).toContain("h-7");
    fireEvent.click(share);
    await screen.findByText("Dana Lee");
    // Every guest of a project views: the row says nothing of what they can do.
    expect(screen.getByText(/^made .*, not opened yet, until /)).toBeTruthy();
    expect(calls.list[0]).toMatchObject({ method: "work.guests.forItem", params: { source: { at: "lifeos", table: "projects", id: "kp1" } } });
    fireEvent.change(screen.getByRole("textbox", { name: "For" }), { target: { value: "Marcus Reed" } });
    // A project's guest views: there is nothing to pick, so no Can row is drawn.
    expect(screen.queryByText("Can")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText(/shown only now/);
    expect(calls.list.find((c) => c.method === "work.guests.create")?.params).toMatchObject({ source: { at: "lifeos", table: "projects", id: "kp1" }, title: "Spring LAN", name: "Marcus Reed", role: "view" });
  });

  it("in a Purdue job starts on anyone at purdue.edu and says Purdue's line, as a file's sheet does", async () => {
    const { ProjectShare } = await import("./Share");
    calls.links = [];
    render(<ProjectShare env="box" project={{ id: "kp1", name: "Spring LAN" }} purdue />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect((await screen.findByRole("combobox", { name: "Who can open" })).textContent).toBe("Anyone at");
    expect((screen.getByRole("textbox", { name: "Domains" }) as HTMLInputElement).value).toBe("purdue.edu");
    expect(screen.getByText(/^Purdue's data: anyone who can read a purdue\.edu mailbox can open this\./)).toBeTruthy();
  });

  it("is named as a project in the held request and in the list of every link", async () => {
    const { View } = await import("./ShareActView");
    const item = { kind: "share.guestLink", payload: { source: PROJECT_LINK.source, title: "Spring LAN", name: "Dana Lee", role: "view", expiresAt: Date.UTC(2026, 11, 18, 12) } } as unknown as HeldItem;
    const held = render(<View item={item} env="box" />);
    for (const words of ["Spring LAN", "Dana Lee", "View"]) expect(screen.getByText(words)).toBeTruthy();
    held.unmount();
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [PROJECT_LINK];
    render(<GuestLinksSection hosts={["box"]} />);
    // The same facts as the sheet's row, with what the link is to: a project's guest views, so no role is said.
    expect(await screen.findByText(/^Spring LAN project, made \w{3} \d+, not opened yet, until \w{3} \d+$/)).toBeTruthy();
  });
});

describe("the held request and the audit list", () => {
  it("shows the link an agent asked for, exactly", async () => {
    const { View } = await import("./ShareActView");
    const item = { kind: "share.guestLink", payload: { source: { at: "lifeos", table: "sheets", id: "ks1" }, title: "Nationals travel budget", name: "Dana Lee", role: "edit", expiresAt: Date.UTC(2026, 11, 18, 12) } } as unknown as HeldItem;
    render(<View item={item} env="box" />);
    for (const words of ["Nationals travel budget", "Dana Lee", "Edit"]) expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText(/Dec 18/)).toBeTruthy();
  });

  it("names a file's held request by the file and its folder's name, never a disk path", async () => {
    const { View } = await import("./ShareActView");
    const item = { kind: "share.guestLink", payload: { source: { at: "file", host: "box", path: "/srv/work/purdue/Trips/Field trip plan.tcdoc" }, title: "Field trip plan", name: "Dana Lee", role: "comment", expiresAt: Date.UTC(2026, 11, 18, 12) } } as unknown as HeldItem;
    render(<View item={item} env="box" />);
    expect(screen.getByText("Field trip plan")).toBeTruthy();
    expect(screen.getByText("in Trips")).toBeTruthy();
    expect(screen.queryByText("In")).toBeNull();
    expect(document.body.textContent).not.toContain("/srv/work");
  });

  it("keeps a row with its menu busy until the host confirms a revoke, and a refusal visible with the row still there", async () => {
    const { ShareButton } = await import("./Share");
    calls.links = [LINK];
    let open: () => void = () => {};
    calls.revokeGate = new Promise((r) => (open = r));
    render(<ShareButton env="box" source={{ at: "lifeos", table: "docs", id: "kd1" }} kind="document" title="Run of show" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Sam Ortiz");
    fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Revoke…" }));
    // Pending: the row stays and its menu is busy.
    await waitFor(() => expect(screen.getByRole("button", { name: "Sam Ortiz's link" }).hasAttribute("disabled")).toBe(true));
    expect(screen.getByText("Sam Ortiz")).toBeTruthy();
    calls.revokeRefusal = "The link was already opened elsewhere";
    await act(async () => open());
    await waitFor(() => expect(screen.getByText(/The link was already opened elsewhere/)).toBeTruthy());
    expect(screen.getByText("Sam Ortiz")).toBeTruthy();
  });

  it("lists a file's link with the file's name and the folder it is in, by the folder's name alone, and says who is in it now", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [{ ...LINK, id: "file1", name: "Dana Lee", title: "Field trip plan", open: 2, source: { at: "file", table: "docs", id: "f".repeat(40), host: "box", path: "/srv/work/purdue/Trips/Field trip plan.tcdoc" } }];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Dana Lee");
    expect(screen.getByText(/^Edit, Field trip plan in Trips, made \w{3} \d+, in it now, until \w{3} \d+$/)).toBeTruthy();
    // No path is shown in a row.
    expect(document.body.textContent).not.toContain("/srv/work");
  });

  it("lists every link, live first, a revoked one muted with no Revoke", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [{ ...LINK, id: "old", name: "Maya Chen", revokedAt: NOW - 1000, open: 0 }, LINK];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    const names = screen.getAllByText(/Sam Ortiz|Maya Chen/).map((n) => n.textContent);
    expect(names).toEqual(["Sam Ortiz", "Maya Chen"]);
    expect(screen.getByText(/^Edit, Run of show, made \w{3} \d+, in it now, until \w{3} \d+$/)).toBeTruthy();
    expect(screen.getByText(/^Edit, Run of show, made \w{3} \d+, revoked \w{3} \d+$/)).toBeTruthy();
    // Replace address… and Revoke… sit in the live row's menu, there at rest; the revoked row says so in a word.
    expect(screen.getAllByRole("button", { name: /'s link$/ })).toHaveLength(1);
    // The revoked link says when, once, in its line.
    expect(document.querySelector('[data-guest-link="old"]')!.textContent!.match(/revoked/gi)).toHaveLength(1);
    await pickLink("Revoke…");
    expect(confirm.asked.at(-1)).toMatchObject({ action: "Revoke" });
  });

  it("says a host's raw failure in his words, naming the computer", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    calls.down.add("win");
    calls.downWords = { win: "work.guests.list: socket hung" };
    render(<GuestLinksSection hosts={["box", "win"]} />);
    expect(await screen.findByText("Windows PC could not list its guest links.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("work.guests");
  });

  it("keeps the links one host gave when another does not answer, with Retry, and lists a link read through two hosts once", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    calls.down.add("win");
    render(<GuestLinksSection hosts={["box", "mac", "win"]} />);
    await screen.findByText("Sam Ortiz");
    expect(screen.getAllByText("Sam Ortiz")).toHaveLength(1);
    expect(screen.getByText("Windows PC did not answer. Try again once it is connected.")).toBeTruthy();
    calls.down.clear();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(screen.queryByText("Windows PC did not answer. Try again once it is connected.")).toBeNull());
    expect(screen.getByText("Sam Ortiz")).toBeTruthy();
  });

  it("spins a failed host's Retry while it asks, and takes no second press meanwhile", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    calls.down.add("win");
    render(<GuestLinksSection hosts={["box", "win"]} />);
    await screen.findByText("Windows PC did not answer. Try again once it is connected.");
    calls.down.clear();
    let open: () => void = () => {};
    calls.listGate = new Promise((r) => (open = r));
    const retry = screen.getByRole("button", { name: "Retry" });
    const asked = calls.list.length;
    fireEvent.click(retry);
    expect(retry.hasAttribute("disabled")).toBe(true);
    expect(retry.querySelector("[data-busy]")).not.toBeNull();
    fireEvent.click(retry);
    expect(calls.list.filter((c) => c.method === "work.guests.list")).toHaveLength(calls.list.slice(0, asked).filter((c) => c.method === "work.guests.list").length + 2);
    calls.listGate = null;
    await act(async () => open());
    await waitFor(() => expect(screen.queryByText("The host did not answer")).toBeNull());
  });

  it("Replace address… asks first, saying the old address stops opening, and rekeys only on Replace", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    expect((document.querySelector("[data-slot=avatar]") as HTMLElement).getAttribute("data-size")).toBe("24");
    confirm.answer = false;
    await pickLink("Replace address…");
    expect(confirm.asked.at(-1)!.body).toBe("Sam Ortiz's current address stops opening. The new one shows here for you to copy.");
    expect(calls.list.some((c) => c.method === "work.guests.rekey")).toBe(false);
    confirm.answer = true;
    await pickLink("Replace address…");
    expect(calls.list.filter((c) => c.method === "work.guests.rekey").map((c) => c.params)).toEqual([{ linkId: "abc" }]);
  });

  it("shows the new address once in the link-made dialog, with Copy, and says so when Copy fails", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    await pickLink("Replace address…");
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("https://tempcode.landonhale.com/g/new#k=secret");
    expect(dialog.textContent).toContain("shown only now");
    // Copy there fails: it says so, and the address stays to select.
    clip.fail = true;
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Copy" })));
    expect(dialog.textContent).toContain("It didn't copy");
    clip.fail = false;
    // Done closes it, and the address is not shown again.
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Done" })));
    await waitFor(() => expect(document.body.textContent).not.toContain("g/new#k=secret"));
  });

  it("Revoke… asks first in the list of every link, and revokes only on Revoke", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    render(<GuestLinksSection hosts={["box"]} />);
    await screen.findByText("Sam Ortiz");
    confirm.answer = false;
    await pickLink("Revoke…");
    expect(confirm.asked.at(-1)).toMatchObject({ title: "Revoke the link?", body: "Sam Ortiz's address stops opening for good.", action: "Revoke" });
    expect(calls.list.some((c) => c.method === "work.guests.revoke")).toBe(false);
    confirm.answer = true;
    await pickLink("Revoke…");
    await waitFor(() => expect(calls.list.filter((c) => c.method === "work.guests.revoke").map((c) => c.params)).toEqual([{ linkId: "abc" }]));
  });

  it("keeps a line for each host that did not answer, with one Retry for the section", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    calls.links = [LINK];
    calls.down.add("win");
    calls.down.add("phone");
    calls.downWords = { win: "The Windows PC did not answer", phone: "The phone did not answer" };
    render(<GuestLinksSection hosts={["box", "win", "phone"]} />);
    await screen.findByText("Sam Ortiz");
    await screen.findByText("The Windows PC did not answer");
    expect(screen.getByText("The phone did not answer")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    // That one Retry reads every host again.
    calls.down.clear();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(screen.queryByText("The phone did not answer")).toBeNull());
    expect(screen.queryByText("The Windows PC did not answer")).toBeNull();
  });

  it("says an empty list in a plain line", async () => {
    const { GuestLinksSection } = await import("./GuestLinksSection");
    render(<GuestLinksSection hosts={["box"]} />);
    expect(await screen.findByText("No guest links")).toBeTruthy();
  });

  it("draws no row when no computer gave its links: the failure says why", async () => {
    const { GuestLinksRow } = await import("./GuestLinksSection");
    calls.down.add("box");
    render(<GuestLinksRow hosts={["box"]} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(document.querySelector('[data-setting="files.guests"]')).toBeNull();
  });

  it("is one open row on Files saying how many links are live and when the next ends, opening the list in a sheet with a find field past eight", async () => {
    const { GuestLinksRow, guestsWords } = await import("./GuestLinksSection");
    expect(guestsWords([], NOW)).toBe("None");
    expect(guestsWords([{ ...LINK, revokedAt: NOW - 1 }], NOW)).toBe("None");
    expect(guestsWords([LINK, { ...LINK, id: "b", expiresAt: LINK.expiresAt + 86_400_000 }], NOW)).toMatch(/^2 links\. The next ends \w{3} \d+$/);
    calls.links = Array.from({ length: 9 }, (_, i) => ({ ...LINK, id: `l${i}`, name: i === 3 ? "Dana Lee" : `Guest ${i}` }));
    render(<GuestLinksRow hosts={["box"]} />);
    expect(await screen.findByText(/^9 links\. The next ends/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Shared with guests" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.change(within(sheet).getByRole("searchbox", { name: "Find a link" }), { target: { value: "dana" } });
    expect(within(sheet).getByText("Dana Lee")).toBeTruthy();
    expect(within(sheet).queryByText("Guest 1")).toBeNull();
  });
});

/** Opens Sam Ortiz's row menu in the list of every link and picks one of its acts. */
async function pickLink(item: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sam Ortiz's link" })));
  const row = await screen.findByRole("menuitem", { name: item });
  await act(async () => fireEvent.click(row));
}

// jsdom has neither; the editor's paste builds one of each, as a browser's paste event carries them.
class TestDataTransfer {
  private readonly data = new Map<string, string>();
  get types() {
    return [...this.data.keys()];
  }
  files = [] as File[];
  items = [] as unknown[];
  setData(type: string, value: string) {
    this.data.set(type, value);
  }
  getData(type: string) {
    return this.data.get(type) ?? "";
  }
}
class TestClipboardEvent extends Event {
  clipboardData: TestDataTransfer | null;
  constructor(type: string, init: EventInit & { clipboardData?: TestDataTransfer } = {}) {
    super(type, init);
    this.clipboardData = init.clipboardData ?? null;
  }
}
const g = globalThis as Record<string, unknown>;
g.DataTransfer ??= TestDataTransfer;
g.ClipboardEvent ??= TestClipboardEvent;

describe("what a guest writes, in the owner's editor", () => {
  it("a javascript: link and a hostile paste run nothing and open nothing", async () => {
    let editor: AnyEditor | null = null;
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    (window as unknown as { __pwned?: number }).__pwned = undefined;
    render(
      <EditorKitProvider value={{ theme: "light" }}>
        <EditorAdaptersProvider adapters={{}}>
          <DocumentEditor documentName="hostile" editable initialMarkdown="Hello" onEditor={(e) => (editor = e)} />
        </EditorAdaptersProvider>
      </EditorKitProvider>,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    // As a guest's socket delivers it: a block whose text is a link to a script.
    act(() => {
      editor!.insertBlocks(
        [{ type: "paragraph", content: [{ type: "link", href: "javascript:window.__pwned=1", content: [{ type: "text", text: "click me", styles: {} }] }] } as never],
        editor!.document[0]!,
        "after",
      );
    });
    // And a paste from the guest's clipboard.
    act(() => {
      editor!.pasteHTML('<p><a href="javascript:window.__pwned=2">pasted</a><img src="x" onerror="window.__pwned=3"><script>window.__pwned=4</script></p>');
    });
    await new Promise((r) => setTimeout(r, 50));
    const root = document.querySelector(".ProseMirror")!;
    // Both reached the text: the guest's words are there, what they would run is not.
    expect(root.textContent).toContain("click me");
    expect(root.textContent).toContain("pasted");
    for (const a of root.querySelectorAll("a")) expect(a.getAttribute("href") ?? "").not.toMatch(/^\s*javascript:/i);
    for (const el of root.querySelectorAll("*")) for (const attr of el.getAttributeNames()) expect(attr.startsWith("on"), `${el.tagName} ${attr}`).toBe(false);
    expect(root.querySelector("script")).toBeNull();
    // A press on the link opens nothing: the editor takes every press, and a script is no address.
    const link = [...root.querySelectorAll("a")].find((a) => a.textContent === "click me");
    if (link) fireEvent.click(link, { metaKey: true });
    expect(opened).not.toHaveBeenCalled();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
});
