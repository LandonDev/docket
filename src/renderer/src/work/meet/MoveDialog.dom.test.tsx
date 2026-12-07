// @vitest-environment jsdom
/**
 * Move (docs/agents/work-meet.md "A booking"): the page's open starts for the booking's length with its own time set
 * aside, the new time as the dialog's title before his press, who the move tells, and LifeOS's refusals in his words:
 * `taken` with the next open times as presses, `wait` while the calendar writes the meeting. LifeOS is a FakeConvex.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AT, BOOKINGS, PAGE } from "./samples";
import { stand, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

const { MoveDialog, moveTold } = await import("./MoveDialog");

const booked = BOOKINGS.find((b) => b._id === "b_booked")!;
const OPEN = [AT(1, 10), AT(1, 11), AT(2, 9)];

beforeEach(() => vi.setSystemTime(AT(0, 10)));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function move(slots: number[] = OPEN) {
  const asked: Record<string, unknown>[] = [];
  const { convex, lifeos } = stand({ "meet:slots": (args: Record<string, unknown>) => (asked.push(args), { minutes: 30, slots }) });
  const onClose = vi.fn();
  render(<MoveDialog lifeos={lifeos} booking={booked} page={PAGE} onClose={onClose} />);
  return { convex, asked, onClose };
}
const dialog = (): HTMLElement => screen.getByRole("dialog");

describe("moving a booking", () => {
  it("reads four weeks of the page's open starts for its length, its own time aside, and titles the dialog with the new time", async () => {
    const { asked } = move();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Tue, Dec 15, 10:00 to 10:30 AM" })).toBeTruthy());
    expect(asked[0]).toMatchObject({ pageId: "page_intro", typeId: booked.typeId, booking: "b_booked" });
    expect((asked[0]!.to as number) - (asked[0]!.from as number)).toBe(28 * 86_400_000);
    // Where it stands now, and who the move tells.
    expect(dialog().textContent).toContain("From Mon, Dec 14, 2:00 to 2:30 PM");
    expect(dialog().querySelector("[data-move-told]")!.textContent).toBe("The calendar's update tells Sam Ortiz.");
  });

  it("moves to the time shown, his press", async () => {
    const { convex, onClose } = move();
    await screen.findByRole("heading", { name: "Tue, Dec 15, 10:00 to 10:30 AM" });
    await act(async () => fireEvent.click(within(dialog()).getByRole("button", { name: "Move" })));
    expect(writesOf(convex, "meet:moveBooking")).toEqual([{ id: "b_booked", start: AT(1, 10) }]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says a time taken meanwhile, with the next open times as presses", async () => {
    const { convex } = move();
    convex.onWrite("meet:moveBooking", () => ({ ok: false, code: "taken", message: "That time is not open. Here are the next open times.", next: [AT(3, 9), AT(3, 10)] }));
    await screen.findByRole("heading", { name: "Tue, Dec 15, 10:00 to 10:30 AM" });
    await act(async () => fireEvent.click(within(dialog()).getByRole("button", { name: "Move" })));
    const fault = await waitFor(() => dialog().querySelector<HTMLElement>("[data-move-fault]")!);
    // Both next times fall on one day: the line names it once and the presses say the times alone.
    expect(fault.textContent).toContain("10:00 AM is no longer open. The next open times on Thu, Dec 17:");
    // The refused time stays chosen and named, and Move is off for it.
    expect(screen.getByRole("heading", { name: "Tue, Dec 15, 10:00 to 10:30 AM" })).toBeTruthy();
    expect((within(dialog()).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(fault).getByRole("button", { name: "9:00 AM" }));
    expect((within(dialog()).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("heading", { name: "Thu, Dec 17, 9:00 to 9:30 AM" })).toBeTruthy();
    expect(dialog().querySelector("[data-move-fault]")).toBeNull();
  });

  it("says the calendar is writing the meeting this moment", async () => {
    const { convex } = move();
    convex.onWrite("meet:moveBooking", () => ({ ok: false, code: "wait", message: "The calendar is writing this booking now. Try again in a minute." }));
    await screen.findByRole("heading", { name: "Tue, Dec 15, 10:00 to 10:30 AM" });
    await act(async () => fireEvent.click(within(dialog()).getByRole("button", { name: "Move" })));
    await waitFor(() => expect(dialog().querySelector("[data-move-fault]")!.textContent).toBe("The calendar is writing this meeting right now. Try again in a minute."));
    // A wait, not a fault: amber.
    expect(dialog().querySelector("[data-move-fault] p")!.className).toContain("text-warning");
  });

  it("says when nothing is open, and offers no Move", async () => {
    move([]);
    expect(await screen.findByText("No open times in the next four weeks.")).toBeTruthy();
    expect((within(dialog()).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells an unconfirmed guest nothing, and a request stays one", () => {
    const unconfirmed = BOOKINGS.find((b) => b._id === "b_unconfirmed")!;
    expect(moveTold(unconfirmed)).toBe("Jordan Wells is not told: their address is not confirmed.");
    expect(moveTold(BOOKINGS.find((b) => b._id === "b_asked")!)).toBe("It stays a request until you answer it.");
  });
});
