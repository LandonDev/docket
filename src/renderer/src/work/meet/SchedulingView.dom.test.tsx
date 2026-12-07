// @vitest-environment jsdom
/**
 * Scheduling: a job's polls, then its booking pages, one row each with its mark, its line of state and its time;
 * ↑ ↓ between rows; a draft opens the maker and any other poll its report; an empty list is one Empty with its
 * verb. LifeOS is a FakeConvex behind the real seam.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workViewNow, workSwitch } from "../../lib/workSwitch";
import { clockIn, dayIn } from "@shared/work/meet";
import { meetLayer, placeOf } from "./place";
import { AT, BOOKINGS, FULL_LIST, PAGE, POLL, pollRow } from "./samples";
import { fakeHost, stand, viewProps } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

const { View, Title } = await import("./SchedulingView");

beforeEach(() => {
  vi.setSystemTime(AT(0, 10));
  fakeHost(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
});

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-meet-row]")];

describe("Scheduling", () => {
  it("lists polls, then booking pages, each row its title over one line of state and its time last", () => {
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
    expect(rows()[0]!.getAttribute("aria-label")).toBe("Captains check-in, Needs you");
  });

  it("moves between rows with ↑ and ↓, across both sections", () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST });
    render(<View {...viewProps(lifeos)} />);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[3]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[4]);
    fireEvent.keyDown(rows()[4]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[3]);
  });

  it("opens a draft in the maker and any other poll on its report, whose title walks back", async () => {
    const { lifeos } = stand({ "meet:list": FULL_LIST, "meet:poll": POLL });
    render(
      <>
        <Title {...viewProps(lifeos)} />
        <View {...viewProps(lifeos)} />
      </>,
    );
    fireEvent.click(rows()[2]!);
    expect(meetLayer.get()).toEqual({ workspaceId: "ws", kind: "maker", poll: "poll_draft" });
    act(() => meetLayer.set(null));
    expect(screen.getByRole("button", { name: "Back to Agenda" })).toBeTruthy();
    fireEvent.click(rows()[1]!);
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
    fireEvent.click(rows()[5]!);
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
});
