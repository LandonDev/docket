// @vitest-environment jsdom
/**
 * Scheduling: a job's polls, then its booking pages, one row each with its mark and its line of state;
 * ↑ ↓ between rows; a draft opens the maker and any other poll its report; an empty list is one Empty with its
 * verb. LifeOS is a FakeConvex behind the real seam.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workViewNow, workSwitch } from "../../lib/workSwitch";
import { clockIn, dayIn } from "@shared/work/meet";
import { meetLayer, placeOf } from "./place";
import { AT, BOOKINGS, FULL_LIST, PAGE, POLL, pageRow, pollRow } from "./samples";
import { fakeHost, stand, viewProps, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const confirms = vi.hoisted(() => ({ asked: [] as { title: string; body?: string; action: string; run?: () => Promise<void> }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({ ...(await original<object>()), confirmAction: async (r: { title: string; body?: string; action: string; run?: () => Promise<void> }) => (confirms.asked.push(r), true) }));

const { View, Title } = await import("./SchedulingView");

beforeEach(() => {
  confirms.asked = [];
  vi.setSystemTime(AT(0, 10));
  fakeHost(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
});

/** Each row, and the press laid over it that opens it and takes the keys. */
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-scheduling] [role=listitem]")];
const opens = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-meet-row]")];

describe("Scheduling", () => {
  it("lists polls, then booking pages, each row its title over one line of state, and no date of its last change", () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST });
    render(<View {...viewProps(lifeos)} />);
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings).toEqual(["Polls", "Booking pages"]);
    const polls = within(screen.getByRole("region", { name: "Polls" })).getAllByRole("listitem");
    expect(polls.map((r) => r.querySelector(".truncate")?.textContent)).toEqual(["Captains check-in", "Spring planning call", "Venue walk-through", "Budget review"]);
    const text = rows().map((r) => r.textContent);
    expect(text[0]).toContain("Everyone has answered, pick a time");
    expect(text[1]).toContain("4 of 6 answered, closes Fri");
    expect(text[2]).toContain("Draft, not shared yet");
    // A picked time in this computer's own zone, as he reads every time.
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(text[3]).toContain(`${dayIn(AT(-6, 14), here)}, ${clockIn(AT(-6, 14), here)}`);
    expect(text[4]).toContain("1 request waits for you");
    expect(text[5]).toContain("3 booked this week");
    expect(text[6]).toContain("Paused");
    // What needs him says so in amber, on its line, and its mark is the wait mark.
    expect(rows()[0]!.querySelector('[data-row-line="warning"]')?.textContent).toBe("Everyone has answered, pick a time");
    expect(rows()[0]!.querySelector('[data-slot="status-mark"]')?.getAttribute("data-state")).toBe("waiting");
    expect(rows()[1]!.querySelector('[data-row-line="warning"]')).toBeNull();
    expect(opens()[0]!.getAttribute("aria-label")).toBe("Captains check-in, Needs you");
    // Round 1 of area P (R1-O9): a bare date at a row's end read as when the meeting is; the line says what matters.
    for (const row of rows()) expect(row.querySelector(".tabular-nums")).toBeNull();
    expect(rows()[0]!.querySelector(".truncate")!.className).toContain("pe-6");
  });

  it("moves between rows with ↑ and ↓, across both sections", () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST });
    render(<View {...viewProps(lifeos)} />);
    opens()[0]!.focus();
    fireEvent.keyDown(opens()[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(opens()[1]);
    fireEvent.keyDown(opens()[3]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(opens()[4]);
    fireEvent.keyDown(opens()[4]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(opens()[3]);
  });

  it("opens a draft in the maker and any other poll on its report, whose title walks back", async () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST, "meet:poll": POLL });
    render(
      <>
        <Title {...viewProps(lifeos)} />
        <View {...viewProps(lifeos)} />
      </>,
    );
    fireEvent.click(opens()[2]!);
    expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker", poll: "poll_draft" });
    act(() => meetLayer.set(null));
    expect(screen.getByRole("button", { name: "Back to Agenda" })).toBeTruthy();
    fireEvent.click(opens()[1]!);
    expect(placeOf("ws").poll).toBe("poll_spring");
    // The name is the open poll's own, read with it.
    expect(await screen.findByText("Spring planning call")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to Scheduling" }));
    expect(placeOf("ws").poll).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Agenda" }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "agenda" });
  });

  it("is one Empty with its two verbs when the job has none", () => {
    const { lifeos } = stand({ "meet:list": { polls: [], pages: [] } });
    render(<View {...viewProps(lifeos)} />);
    expect(screen.getByText("No polls or booking pages")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Poll for a time…" }));
    expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker" });
    fireEvent.click(screen.getByRole("button", { name: "Booking page…" }));
    expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "page-maker" });
  });

  it("opens a booking page's row on its own screen", () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST });
    render(<View {...viewProps(lifeos)} />);
    fireEvent.click(opens()[5]!);
    expect(placeOf("ws")).toEqual({ poll: null, page: "page_intro", booking: null });
  });

  it("opens on the row a search hit names (`at`), once, then forgets it", async () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST, "meet:booking": BOOKINGS.find((b) => b._id === "b_booked"), "meet:page": PAGE, "meet:bookings": BOOKINGS });
    const { openWorkView } = await import("../../lib/workSwitch");
    act(() => openWorkView({ workspaceId: "ws", view: "scheduling", at: "booking:b_booked" }));
    render(<View {...viewProps(lifeos)} />);
    // The booking is read for its page, whose screen then stands with the booking's sheet open.
    await waitFor(() => expect(placeOf("ws")).toEqual({ poll: null, page: "page_intro", booking: "b_booked" }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "scheduling" });
    expect(await screen.findByRole("heading", { name: "Sam Ortiz" })).toBeTruthy();
    act(() => openWorkView({ workspaceId: "ws", view: "scheduling", at: "poll:poll_cap" }));
    await waitFor(() => expect(placeOf("ws")).toEqual({ poll: "poll_cap", page: null, booking: null }));
    act(() => openWorkView({ workspaceId: "ws", view: "scheduling", at: "page:page_intro" }));
    await waitFor(() => expect(placeOf("ws")).toEqual({ poll: null, page: "page_intro", booking: null }));
  });

  it("names a poll with no title, and says a failed read with Retry", () => {
    const { lifeos } = stand({ "meet:list": { polls: [pollRow({ title: " ", state: "draft" })], pages: [] } });
    const { unmount } = render(<View {...viewProps(lifeos)} />);
    expect(rows()[0]!.textContent).toContain("Untitled poll");
    unmount();
    const failing = stand({
      "meet:list": () => {
        throw new Error("Could not find public function for 'meet:list'");
      },
    });
    render(<View {...viewProps(failing.lifeos)} />);
    expect(screen.getByText("Scheduling did not load")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  describe("a row's menu", () => {
    const items = async (): Promise<string[]> => (await screen.findAllByRole("menuitem")).map((r) => r.textContent!);
    const row = (name: string): HTMLElement => rows().find((r) => r.querySelector("[data-meet-row]")!.getAttribute("aria-label")!.startsWith(`${name},`))!;
    /** A list with a draft of each kind beside a published one. */
    const LIST = { polls: FULL_LIST.polls, pages: [pageRow(), pageRow({ _id: "page_draft", title: "Walk-in hours", state: "draft", upcoming: 0, bookedThisWeek: 0 })] };

    it("offers a draft Edit…, Duplicate, Delete… on a right-press, and edits it", async () => {
      const { lifeos } = stand({ "meet:list": LIST });
      render(<View {...viewProps(lifeos)} />);
      fireEvent.contextMenu(row("Venue walk-through"));
      expect(await items()).toEqual(["Edit…", "Duplicate", "Delete…"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" }));
      expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker", poll: "poll_draft" });
    });

    it("offers any other poll Open, Share…, Duplicate, Delete… from its ⋯, and opens it", async () => {
      const { lifeos } = stand({ "meet:list": LIST });
      render(<View {...viewProps(lifeos)} />);
      fireEvent.click(screen.getByRole("button", { name: "More for Spring planning call" }));
      expect(await items()).toEqual(["Open", "Share…", "Duplicate", "Delete…"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
      expect(placeOf("ws")).toEqual({ poll: "poll_spring", page: null, booking: null });
    });

    it("opens the focused row's menu on Shift+F10 and the menu key: a page's Share…, a draft page's Edit…", async () => {
      const { lifeos } = stand({ "meet:list": LIST });
      render(<View {...viewProps(lifeos)} />);
      const live = row("Intro call").querySelector<HTMLElement>("[data-meet-row]")!;
      live.focus();
      fireEvent.keyDown(live, { key: "F10", shiftKey: true });
      expect(await items()).toEqual(["Open", "Share…", "Duplicate", "Delete…"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Share…" }));
      expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "share-page", page: "page_intro" });
      const draft = row("Walk-in hours").querySelector<HTMLElement>("[data-meet-row]")!;
      draft.focus();
      fireEvent.keyDown(draft, { key: "ContextMenu" });
      await waitFor(async () => expect(await items()).toEqual(["Edit…", "Duplicate", "Delete…"]));
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" }));
      expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "page-maker", page: "page_draft" });
    });

    it("duplicates a draft as a new draft, opened in the maker", async () => {
      const { convex, lifeos } = stand({ "meet:list": LIST });
      convex.onWrite("meet:duplicate", () => ({ id: "poll_copy" }));
      render(<View {...viewProps(lifeos)} />);
      fireEvent.contextMenu(row("Venue walk-through"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
      await waitFor(() => expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker", poll: "poll_copy" }));
      expect(writesOf(convex, "meet:duplicate")).toEqual([{ kind: "poll", id: "poll_draft" }]);
    });

    it("deletes a draft poll after a confirm that names it alone, and its row leaves", async () => {
      const { convex, lifeos } = stand({ "meet:list": LIST });
      convex.onWrite("meet:removePoll", () => (convex.answer("meet:list", { ...LIST, polls: LIST.polls.filter((p) => p._id !== "poll_draft") }), { ok: true }));
      render(<View {...viewProps(lifeos)} />);
      fireEvent.contextMenu(row("Venue walk-through"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
      await waitFor(() => expect(confirms.asked).toHaveLength(1));
      // A draft has no answers and no address: the confirm says neither.
      expect(confirms.asked[0]).toEqual({ title: "Delete the draft Venue walk-through?", action: "Delete draft", danger: true, run: expect.any(Function) });
      await act(async () => void (await confirms.asked[0]!.run!()));
      expect(writesOf(convex, "meet:removePoll")).toEqual([{ id: "poll_draft" }]);
      expect(row("Venue walk-through")).toBeUndefined();
      expect(rows()).toHaveLength(5);
    });

    it("deletes a draft page by its id, and a published poll with the report's own words", async () => {
      const { convex, lifeos } = stand({ "meet:list": LIST });
      render(<View {...viewProps(lifeos)} />);
      fireEvent.contextMenu(row("Walk-in hours"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
      await waitFor(() => expect(confirms.asked).toHaveLength(1));
      expect(confirms.asked[0]).toMatchObject({ title: "Delete the draft Walk-in hours?", action: "Delete draft" });
      await act(async () => void (await confirms.asked[0]!.run!()));
      expect(writesOf(convex, "meet:removePage")).toEqual([{ id: "page_draft" }]);
      fireEvent.contextMenu(row("Spring planning call"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
      await waitFor(() => expect(confirms.asked).toHaveLength(2));
      expect(confirms.asked[1]).toMatchObject({ title: "Delete Spring planning call?", body: "Its answers go with it, and its link stops opening.", action: "Delete poll" });
    });

    it("keeps the row when LifeOS refuses, and the confirm says why", async () => {
      const { convex, lifeos } = stand({ "meet:list": LIST });
      convex.onWrite("meet:removePoll", () => ({ ok: false, code: "held", message: "A thread is changing this poll." }));
      render(<View {...viewProps(lifeos)} />);
      fireEvent.contextMenu(row("Venue walk-through"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
      await waitFor(() => expect(confirms.asked).toHaveLength(1));
      await expect(confirms.asked[0]!.run!()).rejects.toThrow("A thread is changing this poll.");
      expect(row("Venue walk-through")).toBeTruthy();
    });
  });
});
