// @vitest-environment jsdom
/**
 * A guest link's chip in a mail draft (work-kit's composer, `MailKit.guestLink` and `guestLinkActs`): its words carry
 * the downloads; Copy address and Open ask the host that holds it for the address each time; Manage… opens the Share
 * sheet for its thing with that link's menu open; Revoke… asks once and then revokes on that host.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GuestLinkRow } from "@shared/contract-work-guests";

const calls = vi.hoisted(() => ({ asked: [] as { env: string; method: string; params: Record<string, unknown> }[], links: [] as unknown[], copied: [] as string[], opened: [] as string[], confirms: [] as string[], answer: true }));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  registry: {
    links: () => [
      { environmentId: "mac", connected: true },
      { environmentId: "box", connected: true },
    ],
    linkOf: (env: string) => ({
      environmentId: env,
      connected: true,
      onPush: () => () => undefined,
      request: async (method: string, params: Record<string, unknown> = {}) => {
        calls.asked.push({ env, method, params });
        if (method === "work.guests.list" || method === "work.guests.forItem") return env === "box" ? calls.links : [];
        if (method === "work.guests.address") return { url: `https://share.landonhale.com/g/${String(params.linkId)}#k=secret` };
        if (method === "work.guests.revoke" || method === "work.guests.setDownloads") return {};
        throw new Error(`unexpected ${method}`);
      },
    }),
    onLink: () => () => undefined,
    environment: () => undefined,
  },
}));
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: async (url: string) => void calls.opened.push(url) }));
vi.mock("../../lib/clipboard", () => ({ copyText: async (text: string) => void calls.copied.push(text) }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<object>()),
  confirmAction: async (request: { title: string }) => (calls.confirms.push(request.title), calls.answer),
}));

const { chipInfo, chipLinkActs, manageAsk, sourceOfRow } = await import("./chipActs");
const { ManageLinkHost } = await import("./ManageLinkHost");
const { dropKeptLinks } = await import("./chipLinks");

const DAY = 86_400_000;
const link = (over: Partial<GuestLinkRow> = {}): GuestLinkRow => ({ id: "kenlink01", name: "Ken Ito", source: { at: "lifeos", table: "sheets", id: "s1" }, title: "Q3 budget", role: "edit", createdAt: Date.now(), expiresAt: Date.now() + 29 * DAY, revokedAt: null, by: "agent", lastOpenedAt: null, open: 0, downloads: ["xlsx", "pdf"], ...over });

afterEach(() => {
  cleanup();
  dropKeptLinks();
  manageAsk.set(null);
  calls.asked.length = 0;
  calls.copied.length = 0;
  calls.opened.length = 0;
  calls.confirms.length = 0;
  calls.answer = true;
});

describe("a draft's guest link chip", () => {
  it("reads its link with the downloads in words, and a file's thing as the Share sheet takes it", () => {
    const now = Date.now();
    const row = link();
    expect(chipInfo(row, now)).toEqual({ name: "Ken Ito", title: "Q3 budget", role: "edit", expiresAt: row.expiresAt, live: true, downloads: ["Excel", "PDF"] });
    expect(chipInfo(link({ downloads: undefined, revokedAt: now }), now)).toMatchObject({ live: false });
    expect(chipInfo(link({ downloads: undefined }), now)).not.toHaveProperty("downloads");
    // A gated link's rule rides the name as a clause; a link with no rule is named as before.
    expect(chipInfo(link({ access: { kind: "domain", domains: ["purdue.edu"] } }), now).name).toBe("Ken Ito, anyone at purdue.edu");
    expect(chipInfo(link({ access: { kind: "emails", emails: ["ken@acme.com", "dana@acme.com"] } }), now).name).toBe("Ken Ito, 2 people");
    expect(chipInfo(link({ access: { kind: "anyone" } }), now).name).toBe("Ken Ito");
    expect(sourceOfRow({ at: "file", host: "box", path: "/w/Plan.tcdoc", table: "docs", id: "d1" })).toEqual({ at: "file", host: "box", path: "/w/Plan.tcdoc" });
  });

  it("copies and opens the address its host gives, asked each time, never kept", async () => {
    calls.links = [link()];
    const acts = chipLinkActs(() => undefined);
    await acts.copy("kenlink01");
    await acts.open("kenlink01");
    expect(calls.copied).toEqual(["https://share.landonhale.com/g/kenlink01#k=secret"]);
    expect(calls.opened).toEqual(["https://share.landonhale.com/g/kenlink01#k=secret"]);
    // Asked of the host that lists it, twice.
    expect(calls.asked.filter((c) => c.method === "work.guests.address").map((c) => c.env)).toEqual(["box", "box"]);
  });

  it("revokes on its host only after he says so once, and the chips read again", async () => {
    calls.links = [link()];
    const forgot: (string | undefined)[] = [];
    const acts = chipLinkActs((id) => void forgot.push(id));
    calls.answer = false;
    expect(await acts.revoke("kenlink01")).toBe(false);
    expect(calls.asked.some((c) => c.method === "work.guests.revoke")).toBe(false);
    calls.answer = true;
    expect(await acts.revoke("kenlink01")).toBe(true);
    expect(calls.confirms).toEqual(["Revoke the link?", "Revoke the link?"]);
    expect(calls.asked.filter((c) => c.method === "work.guests.revoke")).toEqual([{ env: "box", method: "work.guests.revoke", params: { linkId: "kenlink01" } }]);
  });

  it("Manage… opens the Share sheet for its thing, that link's menu open, where downloads turn off", async () => {
    calls.links = [link()];
    render(<ManageLinkHost />);
    await act(async () => chipLinkActs(() => undefined).manage("kenlink01"));
    await waitFor(() => expect(manageAsk.get()).toMatchObject({ env: "box", source: { at: "lifeos", table: "sheets", id: "s1" }, title: "Q3 budget", linkId: "kenlink01", purdue: false }));
    // The sheet is its own chunk, loaded on the press.
    const excel = await screen.findByRole("menuitemcheckbox", { name: "Excel" }, { timeout: 8000 });
    expect(excel.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(excel);
    await waitFor(() => expect(calls.asked.find((c) => c.method === "work.guests.setDownloads")?.params).toEqual({ linkId: "kenlink01", downloads: ["pdf"] }));
  });

  it("Manage… on a Purdue job's link opens the sheet as Purdue's: purdue.edu first, and the line beside Create link", async () => {
    calls.links = [link({ sector: "purdue" })];
    render(<ManageLinkHost />);
    await act(async () => chipLinkActs(() => undefined).manage("kenlink01"));
    await waitFor(() => expect(manageAsk.get()).toMatchObject({ linkId: "kenlink01", purdue: true }));
    expect(await screen.findByText(/^Purdue's data: anyone who can read a purdue\.edu mailbox can open this\./, undefined, { timeout: 8000 })).toBeTruthy();
  });
});
