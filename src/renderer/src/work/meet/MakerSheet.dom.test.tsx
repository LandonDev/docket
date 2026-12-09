// @vitest-environment jsdom
/**
 * The maker: a new poll arrives filled from the defaults and his last choices for the job; Publish holds it to its
 * rules, saying what is wrong beside each field, then saves it, opens it with a public id made here, and hands over
 * to Share; an open poll's days and hours read as words with Duplicate to change. LifeOS is a FakeConvex.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_ID } from "@shared/work/meet";
import { keepPlace } from "../shell/place";
import { meetLayer } from "./place";
import { DRAFT, POLL } from "./samples";
import { fakeHost, stand, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const confirms = vi.hoisted(() => ({ asked: [] as { title: string; body?: string; action: string; run?: () => Promise<void> }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({ ...(await original<object>()), confirmAction: async (r: { title: string; body?: string; action: string; run?: () => Promise<void> }) => (confirms.asked.push(r), true) }));

const { MakerSheet } = await import("./MakerSheet");

// Sun Dec 6 2026, 10:00 AM here.
beforeEach(() => {
  vi.setSystemTime(new Date(2026, 11, 6, 10));
  confirms.asked = [];
  localStorage.clear();
  fakeHost(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function maker(poll: string | null = null, answers: Record<string, unknown> = {}) {
  const { convex, lifeos } = stand(answers);
  const onClose = vi.fn();
  render(<MakerSheet env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} poll={poll} onClose={onClose} />);
  return { convex, onClose, sheet: () => document.querySelector<HTMLElement>("[data-meet-maker]")! };
}
const field = (label: string): HTMLElement => screen.getByLabelText(label);
const pressedDays = (): string[] => [...document.querySelectorAll<HTMLElement>('[aria-label="Days offered"] [aria-pressed="true"]')].map((d) => d.getAttribute("aria-label")!);

describe("a new poll", () => {
  it("arrives filled: the next five weekdays, 9 to 5 in 30-minute slots, only his free time, Google Meet, closing in a week", () => {
    maker();
    expect(screen.getByRole("heading", { name: "New poll" })).toBeTruthy();
    expect((field("Title") as HTMLInputElement).value).toBe("");
    expect(pressedDays()).toEqual(["Monday, December 7", "Tuesday, December 8", "Wednesday, December 9", "Thursday, December 10", "Friday, December 11"]);
    expect((field("From") as HTMLInputElement).value).toBe("9:00 AM");
    expect((field("To") as HTMLInputElement).value).toBe("5:00 PM");
    expect(screen.getByRole("combobox", { name: "Each slot" }).textContent).toBe("30 min");
    expect(screen.getByRole("switch", { name: "Only offer times I am free" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Length" }).textContent).toBe("30 min");
    expect(screen.getByRole("combobox", { name: "Where" }).textContent).toBe("Google Meet");
    expect(screen.getByRole("button", { name: /Closes/ }).textContent).toContain("Dec 13");
    expect(screen.getByRole("combobox", { name: "Keep answers" }).textContent).toBe("30 days after it closes");
    expect(screen.getByRole("switch", { name: "People see each other's names" }).getAttribute("aria-checked")).toBe("true");
    // The host offers Preview (`work.meet.preview`), so the maker draws it.
    expect(screen.getByRole("button", { name: "Preview" })).toBeTruthy();
  });

  it("takes his last choices for the job over the defaults", () => {
    keepPlace("ws", "meet-maker", { slot: 60, length: 60, onlyFree: false, closeDays: 3, where: "later" });
    maker();
    expect(screen.getByRole("combobox", { name: "Each slot" }).textContent).toBe("1 hr");
    expect(screen.getByRole("combobox", { name: "Length" }).textContent).toBe("1 hr");
    expect(screen.getByRole("switch", { name: "Only offer times I am free" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("combobox", { name: "Where" }).textContent).toBe("I will say later");
    expect(screen.getByRole("button", { name: /Closes/ }).textContent).toContain("Dec 9");
  });

  it("asks each Days mode for its own: a month of dates, the days of a week, or dates with no hours", () => {
    maker();
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    const week = screen.getByRole("group", { name: "Days of the week offered" });
    expect(within(week).getAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"))).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    fireEvent.click(within(week).getByRole("button", { name: "Saturday" }));
    expect(within(week).getByRole("button", { name: "Saturday" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Whole days" }));
    expect(screen.getByRole("group", { name: "Days offered" })).toBeTruthy();
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Only offer times I am free" })).toBeNull();
  });

  it("paints days with a drag, the first day deciding set or clear, and never offers a day gone by", () => {
    maker();
    const day = (n: number) => screen.getByRole("button", { name: `Monday, December ${n}` === "" ? "" : new Date(2026, 11, n).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) });
    const grid = screen.getByRole("group", { name: "Days offered" });
    fireEvent.pointerDown(day(14), { button: 0, pointerId: 1 });
    fireEvent.pointerMove(day(15), { pointerId: 1 });
    fireEvent.pointerMove(day(16), { pointerId: 1 });
    fireEvent.pointerUp(grid, { pointerId: 1 });
    expect(pressedDays()).toContain("Wednesday, December 16");
    expect(pressedDays()).toHaveLength(8);
    // A drag that starts on a chosen day clears.
    fireEvent.pointerDown(day(7), { button: 0, pointerId: 2 });
    fireEvent.pointerMove(day(8), { pointerId: 2 });
    fireEvent.pointerUp(grid, { pointerId: 2 });
    expect(pressedDays()).not.toContain("Monday, December 7");
    expect(pressedDays()).toHaveLength(6);
    expect((day(5) as HTMLButtonElement).disabled).toBe(true);
  });

  it("takes the keys to the month's tab stop when the days are what is wrong, and ties the line to it", () => {
    maker();
    fireEvent.change(field("Title"), { target: { value: "Spring planning call" } });
    for (const day of [...document.querySelectorAll<HTMLElement>('[aria-label="Days offered"] [aria-pressed="true"]')]) fireEvent.click(day);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const group = screen.getByRole("group", { name: "Days offered" });
    expect(group.getAttribute("aria-describedby")).toBe("maker-days-error");
    expect(document.getElementById("maker-days-error")!.textContent).toBe("Pick at least one day");
    expect(group.contains(document.activeElement)).toBe(true);
  });

  it("drops a draft's days gone by, and lets a chosen past day be cleared", () => {
    maker("poll_draft", { "meet:poll": { ...DRAFT, dates: ["2026-11-30", "2026-12-14"] } });
    expect(pressedDays()).toEqual(["Monday, December 14"]);
  });

  it("says what is wrong beside the field on Publish, and writes nothing", () => {
    const { convex } = maker();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(field("Title").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Give it a title")).toBeTruthy();
    fireEvent.change(field("Title"), { target: { value: "Spring planning call" } });
    expect(screen.queryByText("Give it a title")).toBeNull();
    fireEvent.change(field("From"), { target: { value: "5 PM" } });
    fireEvent.blur(field("From"));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(screen.getByText("End after it starts")).toBeTruthy();
    expect(convex.writes).toEqual([]);
  });

  it("publishes his press: saves the poll, opens it with a public id made here, keeps his choices, and hands over to Share", async () => {
    const { convex } = maker();
    convex.onWrite("meet:savePoll", () => ({ id: "poll_new", rev: 1 })).onWrite("meet:publish", (args) => ({ path: `/p/${args.publicId as string}` }));
    fireEvent.change(field("Title"), { target: { value: "Spring planning call" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(meetLayer.get()?.kind).toBe("share"));
    const [saved] = writesOf(convex, "meet:savePoll");
    expect(saved).toMatchObject({ sector: "purdue", poll: { title: "Spring planning call", mode: "times", slot: 30, length: 30, onlyFree: true, place: { kind: "video", video: "meet" }, target: { account: "esports@example.com", route: "google" } } });
    expect(saved).not.toHaveProperty("id");
    const [published] = writesOf(convex, "meet:publish");
    expect(published).toMatchObject({ kind: "poll", id: "poll_new", rev: 1 });
    expect(published!.publicId).toMatch(PUBLIC_ID);
    expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "share", poll: "poll_new", path: `/p/${published!.publicId as string}` });
  });

  it("saves a draft with a title alone, and says LifeOS's refusal in its words", async () => {
    const { convex, onClose } = maker();
    convex.onWrite("meet:savePoll", () => {
      throw Object.assign(new Error("[CONVEX] Server Error"), { data: "A poll stays in the job it was made in." });
    });
    fireEvent.change(field("Title"), { target: { value: "Venue walk-through" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("A poll stays in the job it was made in.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    convex.onWrite("meet:savePoll", () => ({ id: "poll_new", rev: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writesOf(convex, "meet:publish")).toEqual([]);
  });
});

describe("a poll he made", () => {
  it("finishes a draft as it was left", () => {
    maker("poll_draft", { "meet:poll": DRAFT });
    expect(screen.getByRole("heading", { name: "Edit poll" })).toBeTruthy();
    expect((field("Title") as HTMLInputElement).value).toBe("Venue walk-through");
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("keeps an open poll's days, hours and gate fixed, with Duplicate to change, and its title, people and close day his", async () => {
    const { convex } = maker("poll_spring", { "meet:poll": POLL });
    const days = screen.getByRole("region", { name: "Days" });
    expect(days.textContent).toContain("Dec 14 to 18");
    expect(days.textContent).toContain("9:00 AM to 5:00 PM, 30 min slots");
    expect(within(days).queryByRole("button", { name: "Dates" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Days offered" })).toBeNull();
    expect(screen.getByRole("region", { name: "The meeting" }).textContent).toContain("30 min, Google Meet");
    // The gate reads as words; Add question is not offered.
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.getByRole("region", { name: "Before they answer" }).textContent).toContain("Only addresses at example.com, confirmed by a code");
    // What stays his.
    expect((field("Title") as HTMLInputElement).readOnly).toBe(false);
    expect(screen.getByRole("list", { name: "People asked" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "People see each other's names" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    convex.onWrite("meet:duplicate", () => ({ id: "poll_copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate to change" }));
    await waitFor(() => expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker", poll: "poll_copy" }));
    expect(writesOf(convex, "meet:duplicate")).toEqual([{ kind: "poll", id: "poll_spring" }]);
  });

  it("saves an open poll's change as the whole poll, its shape as it was", async () => {
    const { convex, onClose } = maker("poll_spring", { "meet:poll": POLL });
    convex.onWrite("meet:savePoll", () => ({ id: "poll_spring", rev: 4 }));
    fireEvent.change(field("Title"), { target: { value: "Spring LAN planning call" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [saved] = writesOf(convex, "meet:savePoll");
    expect(saved).toMatchObject({ id: "poll_spring", poll: { title: "Spring LAN planning call", dates: POLL.dates, window: POLL.window, slot: 30, mode: "times", invitees: POLL.invitees } });
    expect(writesOf(convex, "meet:publish")).toEqual([]);
  });

  it("adds people from People or a typed address, each with Must attend", () => {
    maker();
    const add = screen.getByRole("textbox", { name: "Add people" });
    fireEvent.change(add, { target: { value: "Sam Ortiz, sam.ortiz@example.com" } });
    fireEvent.change(add, { target: { value: "new.person@example.com" } });
    fireEvent.keyDown(add, { key: "Enter" });
    const asked = screen.getByRole("list", { name: "People asked" });
    expect(within(asked).getAllByRole("listitem").map((r) => r.getAttribute("data-invitee"))).toEqual(["sam.ortiz@example.com", "new.person@example.com"]);
    // Round 3 of area P: the address stands under the name on its edge, never 6px after it in a smaller face.
    const sam = within(asked).getAllByRole("listitem")[0]!.querySelector<HTMLElement>("[data-invitee-words]")!;
    expect(sam.className).toContain("flex-col");
    expect(sam.lastElementChild!.textContent).toBe("sam.ortiz@example.com");
    expect(sam.lastElementChild!.hasAttribute("data-invitee-address")).toBe(true);
    const must = screen.getByRole("button", { name: "Sam Ortiz must attend" });
    expect(must.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(must);
    expect(screen.getByRole("button", { name: "Sam Ortiz must attend" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(add, { target: { value: "not an address" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(screen.getByText("Type an address, like sam@example.com")).toBeTruthy();
    // People asked turn the confirm code on by default.
    expect(screen.getByRole("switch", { name: "Confirm the address with a code" }).getAttribute("aria-checked")).toBe("true");
    act(() => fireEvent.click(screen.getByRole("button", { name: "Remove Sam Ortiz" })));
    expect(within(asked).getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("Delete in the footer", () => {
  it("stands only for a draft already saved: never on a new poll or an open one", () => {
    maker();
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
    cleanup();
    maker("poll_spring", { "meet:poll": POLL });
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
    cleanup();
    maker("poll_draft", { "meet:poll": DRAFT });
    // At the footer's start, before Preview, apart from Cancel and the verbs.
    const start = document.querySelector("[data-footer-start]")!;
    expect([...start.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Delete…", "Preview"]);
  });

  it("asks by the draft's name, deletes it by its id, and closes the sheet", async () => {
    const { convex, onClose } = maker("poll_draft", { "meet:poll": DRAFT });
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    expect(confirms.asked[0]).toEqual({ title: "Delete the draft Venue walk-through?", action: "Delete draft", danger: true, run: expect.any(Function) });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => void (await confirms.asked[0]!.run!()));
    expect(writesOf(convex, "meet:removePoll")).toEqual([{ id: "poll_draft" }]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("keeps the sheet open when LifeOS refuses, the confirm saying why", async () => {
    const { convex, onClose } = maker("poll_draft", { "meet:poll": DRAFT });
    convex.onWrite("meet:removePoll", () => ({ ok: false, code: "held", message: "A thread is changing this poll." }));
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    await expect(confirms.asked[0]!.run!()).rejects.toThrow("A thread is changing this poll.");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Edit poll" })).toBeTruthy();
  });
});
