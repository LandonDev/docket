// @vitest-environment jsdom
/**
 * A guest link a thread named by its chip (docs/agents/work-guests.md "A thread's link"): in an answer it is the link,
 * with who it is for, what they can do and until when; Copy address and Open ask the host for the address each time;
 * the Outbox's made request copies its address every time; a held mail says each link it carries above its Send.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GuestLinkRow } from "@shared/contract-work-guests";

const calls = vi.hoisted(() => ({ asked: [] as { method: string; params: Record<string, unknown> }[], links: [] as unknown[], copied: [] as string[], opened: [] as string[], toasts: [] as string[] }));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  registry: {
    linkOf: (env: string) => ({
      environmentId: env,
      connected: true,
      onPush: () => () => undefined,
      request: async (method: string, params: Record<string, unknown> = {}) => {
        calls.asked.push({ method, params });
        if (method === "work.guests.list") return calls.links;
        if (method === "work.guests.address") return { url: params.linkId === "gone0000" ? null : `https://share.landonhale.com/g/${String(params.linkId)}#k=secret` };
        throw new Error(`unexpected ${method}`);
      },
    }),
    onLink: () => () => undefined,
    environment: () => undefined,
  },
}));
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: async (url: string) => void calls.opened.push(url) }));
vi.mock("../../lib/clipboard", () => ({ copyText: async (text: string) => void calls.copied.push(text) }));
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<object>()),
  loadToast: async () => Object.assign((m: string) => void calls.toasts.push(m), { message: (m: string) => void calls.toasts.push(m), error: (m: string) => void calls.toasts.push(`error: ${m}`) }),
}));

const { sessionStore } = await import("../../lib/tcserver/store");
const { TranscriptSessionContext } = await import("../../surfaces/transcriptSession");
const { GuestChip } = await import("./GuestChip");
const { View: ShareAct } = await import("./ShareActView");
const { View: MailAct } = await import("../mail/MailAct");
const { guestChipsToLinks, guestChipOf } = await import("../../surfaces/lifeosLink");
const { dropKeptLinks } = await import("./chipLinks");

const DAY = 86_400_000;
const link = (over: Partial<GuestLinkRow> = {}): GuestLinkRow => ({ id: "kenlink01", name: "Ken Ito", source: { at: "lifeos", table: "sheets", id: "s1" }, title: "Q3 budget", role: "edit", createdAt: Date.now(), expiresAt: Date.now() + 29 * DAY, revokedAt: null, by: "agent", lastOpenedAt: null, open: 0, ...over });

sessionStore.adopt({ id: "t1", environmentId: "box", status: "idle", archived: false, workspaceId: "w1", projectId: null, scope: "work", createdAt: 0, updatedAt: 0 } as never, { created: true });
const inTranscript = (node: React.ReactNode) => render(<TranscriptSessionContext.Provider value="t1">{node}</TranscriptSessionContext.Provider>);

afterEach(() => {
  cleanup();
  dropKeptLinks();
  calls.asked.length = 0;
  calls.copied.length = 0;
  calls.opened.length = 0;
  calls.toasts.length = 0;
});

describe("a chip in an answer", () => {
  it("is read as a link of its own, and only a whole chip", () => {
    expect(guestChipsToLinks("Here: [[guest:kenlink01]].")).toBe("Here: [guest link](#guest:kenlink01).");
    expect(guestChipsToLinks("no [[guest:x]] chip")).toBe("no [[guest:x]] chip");
    expect(guestChipOf("#guest:kenlink01")).toBe("kenlink01");
    expect(guestChipOf("https://example.com/#guest:kenlink01")).toBeNull();
  });

  it("says what it is to, for whom, what they can do and until when; Copy address and Open ask the host each time", async () => {
    calls.links = [link()];
    inTranscript(<GuestChip id="kenlink01" />);
    const chip = await screen.findByRole("button", { name: /Q3 budget for Ken Ito/ });
    expect(chip.textContent).toContain("Edit, until");
    fireEvent.click(chip);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy address" }));
    await waitFor(() => expect(calls.copied).toEqual(["https://share.landonhale.com/g/kenlink01#k=secret"]));
    fireEvent.click(chip);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open" }));
    await waitFor(() => expect(calls.opened).toEqual(["https://share.landonhale.com/g/kenlink01#k=secret"]));
    expect(calls.asked.filter((c) => c.method === "work.guests.address")).toHaveLength(2);
  });

  it("says a gated link's rule between what they can do and until when; a link with no rule reads as before", async () => {
    const { chipWords, shareLine } = await import("./chipLinks");
    const now = Date.now();
    expect(chipWords(link({ access: { kind: "domain", domains: ["purdue.edu"] } }), now).facts).toMatch(/^Edit, anyone at purdue\.edu, until \w{3} \d+$/);
    expect(chipWords(link({ access: { kind: "emails", emails: ["ken@acme.com", "dana@acme.com"] } }), now).facts).toMatch(/^Edit, 2 people, until /);
    expect(chipWords(link(), now).facts).toMatch(/^Edit, until \w{3} \d+$/);
    expect(chipWords(link({ access: { kind: "anyone" } }), now)).toEqual(chipWords(link(), now));
    // The held mail's line, above the Send that covers the link's codes.
    expect(shareLine(link({ access: { kind: "emails", emails: ["ken@acme.com"] } }), now)).toMatch(/^Q3 budget with Ken Ito: Edit, ends \w{3} \d+, opens for ken@acme\.com after proving their address$/);
    expect(shareLine(link({ access: { kind: "domain", domains: ["purdue.edu"] } }), now)).toMatch(/, opens for anyone at purdue\.edu after proving their address$/);
    expect(shareLine(link(), now)).toMatch(/^Q3 budget with Ken Ito: Edit, ends \w{3} \d+$/);
    // A link that no longer opens says that alone.
    expect(shareLine(link({ revokedAt: now - 1, access: { kind: "domain", domains: ["purdue.edu"] } }), now)).toBe("Q3 budget with Ken Ito: no longer opens, so this mail cannot go");
    calls.links = [link({ access: { kind: "domain", domains: ["purdue.edu"] } })];
    inTranscript(<GuestChip id="kenlink01" />);
    expect((await screen.findByRole("button", { name: /Q3 budget for Ken Ito/ })).textContent).toContain("Edit, anyone at purdue.edu, until");
  });

  it("is no button once its link no longer opens, and says so; an id no host lists is said too", async () => {
    calls.links = [link({ revokedAt: Date.now() - 1000 })];
    inTranscript(<GuestChip id="kenlink01" />);
    expect(await screen.findByText("no longer opens")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    dropKeptLinks();
    calls.links = [];
    inTranscript(<GuestChip id="kenlink01" />);
    expect(await screen.findByText("Guest link not found")).toBeTruthy();
  });
});

describe("the Outbox", () => {
  it("offers Copy address on a request his press made, every time", async () => {
    const item = { kind: "share.guestLink", payload: { source: { at: "lifeos", table: "sheets", id: "s1" }, title: "Q3 budget", name: "Ken Ito", role: "edit", expiresAt: Date.now() + DAY }, result: { summary: "Made", ref: { linkId: "kenlink01" } } };
    render(<ShareAct item={item as never} env="box" />);
    for (let i = 0; i < 2; i++) fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    await waitFor(() => expect(calls.copied).toHaveLength(2));
  });

  it("names each guest link a held mail carries above its Send, and one that no longer opens in warning", async () => {
    calls.links = [link(), link({ id: "danalink1", name: "Dana Lee", title: "Roster", revokedAt: Date.now() - 1 })];
    const item = { kind: "mail.send", payload: { id: "ob1", message: { kind: "mail", accountId: "a", to: [{ address: "ken@unify.example" }], cc: [], bcc: [], subject: "Sheets", text: "Budget: [[guest:kenlink01]] Roster: [[guest:danalink1]]", html: "<p>Budget: [[guest:kenlink01]] Roster: [[guest:danalink1]]</p>" } } };
    render(<MailAct item={item as never} env="box" />);
    expect(await screen.findByText(/^Q3 budget with Ken Ito: Edit, ends/)).toBeTruthy();
    const gone = await screen.findByText("Roster with Dana Lee: no longer opens, so this mail cannot go");
    expect(gone.className).toContain("text-warning");
  });

  it("names a gated link's rule in the held mail's line, before the Send that carries it", async () => {
    calls.links = [link({ access: { kind: "emails", emails: ["ken@acme.com"] } })];
    const item = { kind: "mail.send", payload: { id: "ob1", message: { kind: "mail", accountId: "a", to: [{ address: "ken@acme.com" }], cc: [], bcc: [], subject: "Budget", text: "Budget: [[guest:kenlink01]]", html: "<p>Budget: [[guest:kenlink01]]</p>" } } };
    render(<MailAct item={item as never} env="box" />);
    expect(await screen.findByText(/^Q3 budget with Ken Ito: Edit, ends \w{3} \d+, opens for ken@acme\.com after proving their address$/)).toBeTruthy();
  });
});
