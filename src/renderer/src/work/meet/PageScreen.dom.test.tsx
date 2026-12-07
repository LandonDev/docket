// @vitest-environment jsdom
/**
 * A booking page's own screen and a booking's sheet: requests first with Approve and Decline; the bookings by day;
 * the switch that pauses it; Delete's words; and each booking's states in words (unconfirmed with Link and Invite,
 * pending and failed with Retry, a clash with Keep and Cancel, a join link, another job's contact, the differences,
 * the attendee's answer). Share gives each length's address and, once LifeOS makes them, a link for one person.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workSwitch } from "../../lib/workSwitch";
import { LIVE } from "./data";
import { placeOf, setPlace } from "./place";
import { AT, BOOKINGS, PAGE } from "./samples";
import { fakeHost, stand, viewProps, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const native = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: async (url: string) => void native.opened.push(url) }));
const confirms = vi.hoisted(() => ({ asked: [] as { title: string; body?: string; action: string; run?: () => Promise<void> }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({ ...(await original<object>()), confirmAction: async (r: { title: string; body?: string; action: string; run?: () => Promise<void> }) => (confirms.asked.push(r), true) }));

const { Bookings, PageHead } = await import("./PageScreen");
const { SharePageDialog } = await import("./ShareDialog");

beforeEach(() => {
  vi.setSystemTime(AT(0, 10));
  fakeHost((method) => (method === "work.meet.origin" ? { origin: "https://meet.example.com" } : undefined));
  confirms.asked = [];
  native.opened = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
  LIVE.personalLink = true;
});

function screenOf(rows = BOOKINGS) {
  const { convex, lifeos } = stand({ "meet:page": PAGE, "meet:bookings": rows, "meet:booking": (args: Record<string, unknown>) => rows.find((b) => b._id === args.id) ?? null });
  render(<Bookings env="box" workspaceId="ws" lifeos={lifeos} page={PAGE} rows={rows} />);
  return { convex, lifeos };
}
const sections = (): string[] => [...document.querySelectorAll("[data-page-bookings] h2")].map((h) => h.textContent!);
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-booking-row="${id}"]`)!;
const open = async (id: string): Promise<HTMLElement> => {
  fireEvent.click(within(row(id)).getAllByRole("button")[0]!);
  return screen.findByRole("dialog");
};

describe("a booking page's screen", () => {
  it("puts requests first, then the bookings by day, then what is over", () => {
    screenOf();
    expect(sections()).toEqual(["1 request", "Today", "Wed, Dec 16", "Thu, Dec 17", "Over or fell through"]);
    expect(row("b_asked").textContent).toContain("Asks for this time");
    expect(row("b_booked").textContent).toContain("30 min, Google Meet");
    // A write that waits is the row's news, in amber.
    expect(row("b_pending").querySelector(".text-warning")!.textContent).toBe("Waiting to reach the calendar: no calendar has taken it yet");
    expect(row("b_unconfirmed").textContent).toContain("says they are jordan.wells@example.com");
    expect(row("b_cancelled").textContent).toContain("They cancelled");
  });

  it("says a paused page's state once, under the header's switch; a live one has only the switch", () => {
    const { lifeos } = stand({ "meet:page": PAGE });
    const { rerender } = render(<Bookings env="box" workspaceId="ws" lifeos={lifeos} page={PAGE} rows={BOOKINGS} />);
    expect(screen.queryByText(/^Paused/)).toBeNull();
    rerender(<Bookings env="box" workspaceId="ws" lifeos={lifeos} page={{ ...PAGE, state: "paused" }} rows={BOOKINGS} />);
    expect(screen.getByText("Paused: its link takes no bookings")).toBeTruthy();
    // A row away from its day's heading says its day over its time.
    expect(row("b_asked").textContent).toContain("Tue, Dec 152:00 PM");
  });

  it("offers Retry in the row of a calendar write that waits or was refused, never on one that clashes", async () => {
    const { convex } = screenOf();
    expect(within(row("b_clash")).queryByRole("button", { name: "Retry" })).toBeNull();
    expect(within(row("b_booked")).queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(within(row("b_failed")).getByRole("button", { name: "Retry" }));
    fireEvent.click(within(row("b_pending")).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writesOf(convex, "meet:retry")).toEqual([{ id: "b_failed" }, { id: "b_pending" }]));
  });

  it("approves and declines a request in place, his press", async () => {
    const { convex } = screenOf();
    fireEvent.click(within(row("b_asked")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(writesOf(convex, "meet:decide")).toEqual([{ id: "b_asked", approve: true }]));
    fireEvent.click(within(row("b_asked")).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(writesOf(convex, "meet:decide")).toHaveLength(2));
    expect(writesOf(convex, "meet:decide")[1]).toEqual({ id: "b_asked", approve: false });
  });

  it("pauses and opens again with its one switch, and says Delete keeps the meetings", async () => {
    const { convex, lifeos } = stand({ "meet:page": PAGE });
    render(<PageHead {...viewProps(lifeos)} id="page_intro" />);
    fireEvent.click(screen.getByRole("switch", { name: "Taking bookings" }));
    await waitFor(() => expect(writesOf(convex, "meet:setPageState")).toEqual([{ id: "page_intro", state: "paused" }]));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect((await screen.findAllByRole("menuitem")).map((r) => r.textContent)).toEqual(["Edit…", "Duplicate", "Delete…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    expect(confirms.asked[0]).toMatchObject({ title: "Delete Intro call?", body: "Its link stops opening. Meetings already booked stay on your calendar.", action: "Delete page" });
    setPlace("ws", { page: "page_intro" });
    await act(async () => void (await confirms.asked[0]!.run!()));
    expect(writesOf(convex, "meet:removePage")).toEqual([{ id: "page_intro" }]);
    expect(placeOf("ws").page).toBeNull();
  });
});

describe("a booking's sheet", () => {
  it("reads a booked meeting: when, its join link, who, what they answered, on the calendar, their acceptance", async () => {
    screenOf();
    const sheet = await open("b_booked");
    expect(within(sheet).getByRole("heading", { name: "Sam Ortiz" })).toBeTruthy();
    expect(sheet.textContent).toContain("Mon, Dec 14, 2:00 to 2:30 PM");
    expect(sheet.querySelector("[data-booking-state]")!.textContent).toBe("Booked, 30 min");
    fireEvent.click(within(sheet).getByRole("button", { name: "Join" }));
    expect(native.opened).toEqual(["https://meet.example.com/abc-defg-hij"]);
    expect(within(sheet).getByText("A contact in this job")).toBeTruthy();
    expect(within(sheet).getByRole("region", { name: "What they answered" }).querySelector("dl")!.textContent).toBe("Which team are you with?Purdue Esports");
    expect(sheet.querySelector("[data-booking-calendar]")!.textContent).toBe("On the calendar");
    expect(within(sheet).getByText("They accepted the invitation")).toBeTruthy();
    // A booking that holds a time: Cancel booking at the footer's start, Move… beside Done.
    expect(within(sheet).getByRole("button", { name: "Cancel booking" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Move…" })).toBeTruthy();
  });

  it("cancels after a confirm that says the invited guest gets the calendar's cancellation", async () => {
    const { convex } = screenOf();
    const sheet = await open("b_booked");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    expect(confirms.asked[0]).toMatchObject({ title: "Cancel Sam Ortiz's booking?", body: "The meeting comes off your calendar. Sam Ortiz gets the calendar's cancellation.", action: "Cancel booking", keep: "Keep booking" });
    await act(async () => void (await confirms.asked[0]!.run!()));
    expect(writesOf(convex, "meet:cancelBooking")).toEqual([{ id: "b_booked" }]);
  });

  it("says an unconfirmed guest is not told of a cancel", async () => {
    screenOf();
    const sheet = await open("b_unconfirmed");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    expect(confirms.asked[0]!.body).toBe("The meeting comes off your calendar. Jordan Wells is not told: their address is not confirmed.");
  });

  it("says a booking that never reached the calendar is a held time let go, which the calendar tells no one", async () => {
    screenOf();
    const sheet = await open("b_pending");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(confirms.asked).toHaveLength(1));
    expect(confirms.asked[0]!.body).toBe("This releases the held time. Dana Lee gets no calendar notice.");
    // What happened: every event its own time, the day said once in a column of its own.
    expect([...sheet.querySelectorAll("[data-history]")].map((li) => [...li.children].map((c) => c.textContent))).toEqual([
      ["Sun, Dec 13", "10:00 AM", "Booked from the page"],
      ["", "10:01 AM", "Waiting for the calendar"],
    ]);
  });

  it("says an unconfirmed address as \"says they are\", with Link and Invite, his presses", async () => {
    const { convex } = screenOf();
    const sheet = await open("b_unconfirmed");
    expect(within(sheet).getByText("says they are jordan.wells@example.com")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Link" }));
    await waitFor(() => expect(writesOf(convex, "meet:linkBooking")).toEqual([{ id: "b_unconfirmed" }]));
    fireEvent.click(within(sheet).getByRole("button", { name: "Invite" }));
    await waitFor(() => expect(writesOf(convex, "meet:invite")).toEqual([{ id: "b_unconfirmed" }]));
    expect(sheet.textContent).toContain("Room 204, Esports Center");
  });

  it("offers Retry for a write that waits or was refused, with the calendar's reason", async () => {
    const { convex } = screenOf();
    const sheet = await open("b_failed");
    expect(sheet.querySelector("[data-booking-calendar]")!.textContent).toBe("The calendar refused it: the Google account must be connected again");
    fireEvent.click(within(sheet).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writesOf(convex, "meet:retry")).toEqual([{ id: "b_failed" }]));
    // Another job's contact: one press adds them to this job; what they typed that differs is listed.
    expect(within(sheet).getByText("Matches a contact in another job")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Add to this job" }));
    await waitFor(() => expect(writesOf(convex, "meetPeople:addToJob")).toEqual([{ bookingId: "b_failed" }]));
    expect(sheet.querySelector("[data-booking-differs]")!.textContent).toBe("Organization: they typed Harlan Valley HS, you hold Harlan Valley High School");
  });

  it("lets him keep or cancel a booking the calendar now clashes with", async () => {
    const { convex } = screenOf();
    const sheet = await open("b_clash");
    expect(sheet.querySelector("[data-booking-calendar]")!.textContent).toBe("Something else is in the calendar at this time now");
    fireEvent.click(within(sheet).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(writesOf(convex, "meet:settleClash")).toEqual([{ id: "b_clash", keep: true }]));
    expect(within(sheet).getByText("They said maybe to the invitation")).toBeTruthy();
  });

  it("approves or declines a request from its footer", async () => {
    const { convex } = screenOf();
    const sheet = await open("b_asked");
    expect(sheet.querySelector("[data-booking-calendar]")!.textContent).toBe("Not on the calendar until you approve it");
    expect(within(sheet).getByRole("region", { name: "What they answered" }).querySelector("dl")!.textContent).toBe("Which team are you with?Ridgeline varsityWhat would you like to talk about?Joining the spring league.");
    fireEvent.click(within(sheet).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(writesOf(convex, "meet:decide")).toEqual([{ id: "b_asked", approve: true }]));
  });
});

/** Every address the dialog draws, as its words read: each part between slashes is its own span, kept whole. */
const addresses = (): string[] => [...document.querySelectorAll("[data-address-words]")].map((a) => a.textContent ?? "");

describe("sharing a booking page", () => {
  it("gives the page's address, each length's, and a link for one person", async () => {
    const { lifeos } = stand({ "meet:page": PAGE });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toEqual(["meet.example.com/b/intro-call", "meet.example.com/b/intro-call/15-min", "meet.example.com/b/intro-call/30-min", "meet.example.com/b/intro-call/60-min"]));
    expect(document.querySelector("[data-meet-personal]")).toBeTruthy();
  });

  it("keeps a long slug's length rows whole beside Copy and Copied: a part wider than the column wraps inside itself", async () => {
    const write = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText: write } });
    const { lifeos } = stand({ "meet:page": { ...PAGE, slug: "weekend-coaching-windows" } });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()[1]).toBe("meet.example.com/b/weekend-coaching-windows/15-min"));
    const row = document.querySelectorAll<HTMLElement>("[data-meet-address]")[1]!;
    // The 24-character slug is one part, free to wrap inside itself when the row is narrower than it (never clipped
    // or run under Copy: the address's column is min-w-0 and shrinks, Copy keeps its width).
    const slug = [...row.querySelectorAll<HTMLElement>("[data-address-part]")].find((p) => p.textContent === "weekend-coaching-windows")!;
    expect(slug.className).toContain("max-w-full");
    expect(slug.className).toContain("[overflow-wrap:anywhere]");
    expect(slug.className).not.toContain("whitespace-nowrap");
    const words = row.querySelector<HTMLElement>("[data-address-words]")!;
    expect(words.className).toContain("min-w-0 flex-1");
    // A part that must wrap breaks after a dot first, never inside "example".
    expect(row.querySelector("[data-address-part]")!.innerHTML).toBe("meet.<wbr>example.<wbr>com");
    // In a narrow dialog the address goes under its label, the row's whole width, and Copy stays on the label's line.
    expect(row.parentElement!.className).toContain("@container/share");
    expect(row.className).toContain("@max-[20rem]/share:flex-wrap");
    expect(words.className).toContain("@max-[20rem]/share:order-last @max-[20rem]/share:basis-full");
    // Copy is as wide as Copied, so the press never moves the words: only its own word changes.
    const press = within(row).getByRole("button", { name: "Copy the address for 15 min" });
    const word = press.querySelector("span[data-copy-word]")!;
    expect(word.className).toContain("before:content-['Copied']");
    expect(word.textContent).toBe("Copy");
    fireEvent.click(press);
    await waitFor(() => expect(word.textContent).toBe("Copied"));
    expect(word.className).toContain("before:content-['Copied']");
    expect(write).toHaveBeenCalledWith("https://meet.example.com/b/weekend-coaching-windows/15-min");
    expect(row.querySelector("[data-address-words]")!.textContent).toBe("meet.example.com/b/weekend-coaching-windows/15-min");
  });

  it("names two lengths of the same minutes by their places, the maker's order breaking a tie, and each Copy copies its own", async () => {
    const write = vi.fn(async (_: string) => {});
    Object.assign(navigator, { clipboard: { writeText: write } });
    const meet = { kind: "video" as const, video: "meet" as const };
    const types = [
      { id: "30-min", minutes: 30, place: meet, questions: [] },
      { id: "30-min-2", minutes: 30, place: { kind: "place" as const, text: "Room 204", drive: true }, questions: [] },
      { id: "30-min-3", minutes: 30, place: meet, questions: [{ id: "q1", label: "Your team", type: "short" as const, required: false }] },
      { id: "60-min", minutes: 60, place: meet, questions: [] },
    ];
    const { lifeos } = stand({ "meet:page": { ...PAGE, types } });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toHaveLength(5));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-meet-address]")].slice(1);
    const names = ["30 min, Google Meet (1)", "30 min, Room 204", "30 min, Google Meet (2)", "1 hour"];
    expect(rows.map((r) => r.getAttribute("data-meet-address"))).toEqual(names);
    // The longer names put every row's address under its name, so no name squeezes a column.
    for (const row of rows) expect(row.className).toContain("flex-wrap");
    for (const [i, row] of rows.entries()) {
      fireEvent.click(within(row).getByRole("button", { name: `Copy the address for ${names[i]}` }));
      await waitFor(() => expect(write).toHaveBeenLastCalledWith(`https://meet.example.com/b/intro-call/${types[i]!.id}`));
    }
    expect(write).toHaveBeenCalledTimes(4);
  });

  it("names each Copy for its own address, in the word it shows: the page's, a length's, a person's link", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
    const { lifeos } = stand({ "meet:page": PAGE });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toHaveLength(4));
    expect(screen.getAllByRole("button", { name: /^Cop(y|ied) / }).map((b) => b.getAttribute("aria-label"))).toEqual(["Copy the page's address", "Copy the address for 15 min", "Copy the address for 30 min", "Copy the address for 1 hour"]);
    fireEvent.click(screen.getByRole("button", { name: "Copy the page's address" }));
    expect(await screen.findByRole("button", { name: "Copied the page's address" })).toBeTruthy();
  });

  it("gives a page of one length its own address alone, with no length rows", async () => {
    const { lifeos } = stand({ "meet:page": { ...PAGE, types: PAGE.types.slice(0, 1) } });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toEqual(["meet.example.com/b/intro-call"]));
    expect(screen.queryByText("Straight to one length")).toBeNull();
  });

  it("puts every address under its name when one name is wider than the name column: a page of 30, 60 and 90 minutes", async () => {
    const meet = { kind: "video" as const, video: "meet" as const };
    const types = [30, 60, 90].map((minutes) => ({ id: `${minutes}-min`, minutes, place: meet, questions: [] }));
    const { lifeos } = stand({ "meet:page": { ...PAGE, types } });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toHaveLength(4));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-meet-address]")].slice(1);
    expect(rows.map((r) => r.getAttribute("data-meet-address"))).toEqual(["30 min", "1 hour", "1 h 30 min"]);
    // "1 h 30 min" never wraps in a 48px column: no row keeps one, all three alike.
    for (const row of rows) {
      expect(row.className).toMatch(/(^| )flex-wrap( |$)/);
      expect(row.querySelector("span.text-xs")!.className).not.toContain("w-12");
    }
  });

  it("names lengths by their minutes alone while no two share them", async () => {
    const { lifeos } = stand({ "meet:page": PAGE });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()).toHaveLength(4));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-meet-address]")].slice(1);
    expect(rows.map((r) => r.getAttribute("data-meet-address"))).toEqual(["15 min", "30 min", "1 hour"]);
    expect(screen.getAllByRole("button", { name: /^Copy the address for / }).map((b) => b.getAttribute("aria-label"))).toEqual(["Copy the address for 15 min", "Copy the address for 30 min", "Copy the address for 1 hour"]);
    for (const row of rows) expect(row.className).not.toMatch(/(^| )flex-wrap/);
  });

  it("hides the one-person link while LifeOS does not make them", async () => {
    LIVE.personalLink = false;
    const { lifeos } = stand({ "meet:page": PAGE });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    await waitFor(() => expect(addresses()[0]).toBe("meet.example.com/b/intro-call"));
    expect(document.querySelector("[data-meet-personal]")).toBeNull();
  });

  it("says the person picker's own states: no one with an address, and a read LifeOS refused, with Retry", async () => {
    LIVE.personalLink = true;
    const nobody = stand({ "meet:page": PAGE, "people:directory": [{ _id: "p_x", name: "Sam Ortiz", emails: [] }] });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={nobody.lifeos} page="page_intro" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Make…" }));
    expect(await screen.findByText("No one in this job has an email address")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "For" })).toBeNull();
    expect((screen.getByRole("button", { name: "Make the link" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    const refused = stand({
      "meet:page": PAGE,
      "people:directory": () => {
        throw new Error("LifeOS is not answering");
      },
    });
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={refused.lifeos} page="page_intro" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Make…" }));
    const line = await waitFor(() => document.querySelector<HTMLElement>('[data-meet-missing="read"]')!);
    expect(line.textContent).toBe("LifeOS is not answeringRetry");
    expect(screen.queryByText("No one in this job has an email address")).toBeNull();
  });

  it("makes a link for one person with a secret made here, shown once", async () => {
    LIVE.personalLink = true;
    const { convex, lifeos } = stand({ "meet:page": PAGE });
    convex.onWrite("meet:personalLink", () => ({ expiresAt: AT(14, 10) }));
    render(<SharePageDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} page="page_intro" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Make…" }));
    const field = screen.getByRole("combobox", { name: "For" });
    expect(field.textContent).toBe("Pick someone in this job");
    expect((screen.getByRole("button", { name: "Make the link" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => fireEvent.click(field));
    const option = await screen.findByRole("option", { name: "Dana Lee, dana.lee@example.com" });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
    });
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await waitFor(() => expect(writesOf(convex, "meet:personalLink")).toHaveLength(1));
    const asked = writesOf(convex, "meet:personalLink")[0] as { pageId: string; personId: string; secret: string };
    expect(asked).toMatchObject({ pageId: "page_intro", personId: "p_dana" });
    expect(asked.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await waitFor(() => expect(addresses()).toEqual([`meet.example.com/b/intro-call#i=${asked.secret}`]));
    expect(screen.getByText(/Shown this once/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the link" })).toBeTruthy();
  });
});
