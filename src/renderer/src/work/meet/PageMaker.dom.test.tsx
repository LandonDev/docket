// @vitest-environment jsdom
/**
 * The booking page maker: the plan's defaults, the address written from the title with "taken" said beside it, the
 * job's saved hours edited through LifeOS, a page's own hours, a length added, Mails this page sends, Purdue's line,
 * and Publish saving the page then opening it with his press. LifeOS is a FakeConvex.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { meetLayer } from "./place";
import { JOB_HOURS, PAGE, TWO_TARGETS } from "./samples";
import { fakeHost, stand, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const native = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: async (url: string) => void native.opened.push(url) }));

const confirms = vi.hoisted(() => ({ asked: [] as { title: string; body?: string; action: string; run?: () => Promise<void> }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({ ...(await original<object>()), confirmAction: async (r: { title: string; body?: string; action: string; run?: () => Promise<void> }) => (confirms.asked.push(r), true) }));

const { PageMakerSheet } = await import("./PageMaker");

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 11, 6, 10));
  confirms.asked = [];
  localStorage.clear();
  fakeHost((method) => (method === "work.meet.origin" ? { origin: "https://meet.example.com" } : undefined));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function maker(page: string | null = null, answers: Record<string, unknown> = {}, sector = "purdue") {
  const { convex, lifeos } = stand({ "meet:hours": JOB_HOURS, ...answers });
  const onClose = vi.fn();
  render(<PageMakerSheet env="box" workspaceId="ws" sector={sector as "purdue"} lifeos={lifeos} page={page} onClose={onClose} />);
  return { convex, onClose };
}
const combo = (name: string): string => screen.getByRole("combobox", { name }).textContent!;

async function choose(trigger: HTMLElement, name: string) {
  await act(async () => fireEvent.click(trigger));
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}

describe("a new booking page", () => {
  it("arrives with the plan's defaults and the job's saved hours", async () => {
    maker();
    expect(screen.getByRole("heading", { name: "New booking page" })).toBeTruthy();
    expect(document.querySelector("[data-length]")!.textContent).toContain("30 min, Google Meet");
    expect(document.querySelector("[data-hours-line]")!.textContent).toBe("Mon to Thu 9:00 AM to 5:00 PM, Fri 9:00 AM to 12:00 PM");
    // A run of days stays whole; the space after its comma, outside it, is where the line may break.
    expect([...document.querySelectorAll("[data-hours-line] > span")].map((r) => r.textContent)).toEqual(["Mon to Thu 9:00 AM to 5:00 PM,", "Fri 9:00 AM to 12:00 PM"]);
    expect([combo("Free before"), combo("Free after"), combo("Starts every"), combo("Notice"), combo("Open ahead"), combo("Bookings a day")]).toEqual(["15 min", "15 min", "30 min", "4 hours", "30 days", "4"]);
    expect(screen.getByRole("button", { name: "Books at once" }).getAttribute("aria-pressed")).toBe("true");
    expect(combo("They may change or cancel")).toBe("12 hours before");
    expect(combo("Remind them")).toBe("No reminder");
    expect(combo("Bookings in all")).toBe("No limit");
    expect(screen.getByRole("switch", { name: "Any job's calendar has an event" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "A tentative event counts" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "An all-day event counts" }).getAttribute("aria-checked")).toBe("false");
    // A page that books at once confirms the address by default.
    expect(screen.getByRole("switch", { name: "Confirm the address with a code" }).getAttribute("aria-checked")).toBe("true");
    // Purdue's calendar is read from its feed, a quarter hour behind at worst.
    expect(screen.getByText("Purdue's calendar can be 15 minutes behind")).toBeTruthy();
  });

  it("writes the address from the title, shows it whole, and says a taken one beside it", async () => {
    const { convex } = maker();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Intro Call" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("intro-call");
    expect(await screen.findByText("meet.example.com/b/")).toBeTruthy();
    convex.onWrite("meet:savePage", () => ({ ok: false, code: "slug-taken" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("That address is taken. Pick another.")).toBeTruthy();
    expect(writesOf(convex, "meet:publish")).toEqual([]);
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "intro-call-2" } });
    expect(screen.queryByText("That address is taken. Pick another.")).toBeNull();
  });

  it("publishes his press: saves the page, opens it, and hands over to Share", async () => {
    const { convex } = maker();
    convex.onWrite("meet:savePage", () => ({ id: "page_new", rev: 1 })).onWrite("meet:publish", () => ({ path: "/b/intro-call" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Intro call" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "share-page", page: "page_new" }));
    expect(writesOf(convex, "meet:savePage")[0]).toMatchObject({ sector: "purdue", page: { slug: "intro-call", title: "Intro call", hours: "saved", mode: "instant", confirmEmail: true, types: [{ id: "30-min", minutes: 30, place: { kind: "video", video: "meet" } }] } });
    expect(writesOf(convex, "meet:publish")).toEqual([{ kind: "page", id: "page_new", rev: 1 }]);
  });

  it("edits the job's saved hours through LifeOS, and a page's own in the form", async () => {
    const { convex } = maker();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Purdue hours" });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Open on Saturday" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writesOf(convex, "meet:saveHours")).toHaveLength(1));
    const saved = writesOf(convex, "meet:saveHours")[0] as { sector: string; hours: { from: number; to: number }[][]; rules: unknown };
    expect(saved.sector).toBe("purdue");
    expect(saved.hours[6]).toEqual([{ from: 540, to: 1020 }]);
    expect(saved.rules).toEqual(JOB_HOURS.rules);
    await waitFor(() => expect(document.querySelector("[data-hours-line]")!.textContent).toContain("Sat 9:00 AM to 5:00 PM"));
    // This page's own: no LifeOS write until the page is saved.
    fireEvent.click(screen.getByRole("button", { name: "This page's own" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const own = await screen.findByRole("dialog", { name: "This page's hours" });
    fireEvent.click(within(own).getByRole("switch", { name: "Open on Monday" }));
    fireEvent.click(within(own).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.querySelector("[data-hours-line]")!.textContent).not.toContain("Mon"));
    expect(writesOf(convex, "meet:saveHours")).toHaveLength(1);
  });

  it("adds a length in person, leaving time to drive", async () => {
    maker();
    fireEvent.click(screen.getByRole("button", { name: "Add a length" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a length" });
    await choose(within(dialog).getByRole("combobox", { name: "Length" }), "1 hour");
    await choose(within(dialog).getByRole("combobox", { name: "Where" }), "In person");
    expect(within(dialog).getByRole("switch", { name: "Leave time to drive" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(within(dialog).getByText("Say where")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Place"), { target: { value: "Room 204" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect([...document.querySelectorAll("[data-length]")].map((r) => r.getAttribute("data-length"))).toEqual(["30-min", "60-min"]));
    expect(document.querySelector('[data-length="60-min"]')!.textContent).toContain("1 hour, Room 204");
  });

  it("reads Mails this page sends: the code's fixed words, the reminder when set, and that the calendar tells the rest", async () => {
    maker();
    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    const dialog = await screen.findByRole("dialog", { name: "Mails this page sends" });
    expect(dialog.textContent).toContain("123456 is your confirmation code");
    expect(dialog.textContent).toContain("Your confirmation code is 123456. It works for ten minutes.");
    expect(dialog.textContent).not.toContain("The reminder");
    expect(dialog.textContent).toContain("Your calendar sends invites, updates and cancellations.");
  });

  it("previews a page as a visitor sees it: saved first, then the host's test address for the page, opened outside", async () => {
    native.opened = [];
    const host = fakeHost((method) => (method === "work.meet.origin" ? { origin: "https://meet.example.com" } : method === "work.meet.preview" ? { url: "https://meet.example.com/b/intro-call#t=ticket", expiresAt: 1 } : undefined));
    const { convex } = maker();
    convex.onWrite("meet:savePage", () => ({ id: "page_new", rev: 1 }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Intro call" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(native.opened).toEqual(["https://meet.example.com/b/intro-call#t=ticket"]));
    expect(host.asked.filter((a) => a.method === "work.meet.preview").map((a) => a.params)).toEqual([{ workspaceId: "ws", kind: "page", id: "page_new" }]);
  });

  it("moves each length's link to what a new calendar makes, and offers no link it lacks", async () => {
    maker(null, { "meet:targets": TWO_TARGETS });
    expect(document.querySelector("[data-length]")!.textContent).toContain("30 min, Google Meet");
    await choose(screen.getByRole("combobox", { name: "Calendar" }), "Esports Outlook");
    expect(document.querySelector("[data-length]")!.textContent).toContain("30 min, Teams meeting");
    fireEvent.click(screen.getByRole("button", { name: "Add a length" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a length" });
    expect(within(dialog).getByRole("combobox", { name: "Where" }).textContent).toBe("Teams meeting");
    await act(async () => fireEvent.click(within(dialog).getByRole("combobox", { name: "Where" })));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).not.toContain("Google Meet");
  });

  it("keeps a live page's address fixed, and saves its change with Save", async () => {
    const { convex, onClose } = maker("page_intro", { "meet:page": PAGE });
    expect(screen.getByRole("heading", { name: "Edit booking page" })).toBeTruthy();
    // Fixed once out: the address reads as words, never a field he might take for one.
    expect(screen.queryByLabelText("Address")).toBeNull();
    expect(document.querySelector("[data-address-fixed]")!.textContent).toMatch(/\/b\/intro-call$/);
    expect([...document.querySelectorAll("[data-length]")].map((r) => r.textContent!.split("Edit")[0])).toEqual(["15 min, Google Meet", "30 min, Google Meet1 question", "1 hour, Room 204, Esports Center"]);
    convex.onWrite("meet:savePage", () => ({ id: "page_intro", rev: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writesOf(convex, "meet:savePage")[0]).toMatchObject({ id: "page_intro", page: { slug: "intro-call" } });
    expect(writesOf(convex, "meet:publish")).toEqual([]);
  });
});

describe("Delete in the footer", () => {
  const DRAFT_PAGE = { ...PAGE, _id: "page_draft", state: "draft" as const, title: "Walk-in hours" };

  it("stands only for a draft already saved, and deletes it by its id after a confirm that names it", async () => {
    maker("page_intro", { "meet:page": PAGE });
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
    cleanup();
    const { convex, onClose } = maker("page_draft", { "meet:page": DRAFT_PAGE });
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    // A draft has no bookings and no address: the confirm says neither.
    expect(confirms.asked[0]).toEqual({ title: "Delete the draft Walk-in hours?", action: "Delete draft", danger: true, run: expect.any(Function) });
    await act(async () => void (await confirms.asked[0]!.run!()));
    expect(writesOf(convex, "meet:removePage")).toEqual([{ id: "page_draft" }]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("keeps the sheet open when LifeOS refuses, the confirm saying why", async () => {
    const { convex, onClose } = maker("page_draft", { "meet:page": DRAFT_PAGE });
    convex.onWrite("meet:removePage", () => ({ ok: false, code: "held", message: "LifeOS is busy, try again." }));
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    await expect(confirms.asked[0]!.run!()).rejects.toThrow("LifeOS is busy, try again.");
    expect(onClose).not.toHaveBeenCalled();
  });
});
