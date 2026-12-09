// @vitest-environment jsdom
/**
 * Meeting pickers around the rest of Docket (docs/agents/work-meet.md "Around Docket"): the held `meet.publish` card,
 * the rows Today lists from LifeOS's `meet:attention`, Agenda's Open booking and Open poll, and the tell's way in.
 * LifeOS is a FakeConvex; the people are made up at example.com.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HeldItem } from "@shared/work";
import type { AttentionRow } from "@shared/work/meet";
import { workViewNow } from "../../lib/workSwitch";
import type { AgendaEvent } from "../tasks/client";
import type { TodayWorkspace } from "../today/types";
import { publishEffect } from "@shared/work/meet";
import { fakeHost, stand, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const went = vi.hoisted(() => ({ to: [] as unknown[] }));
vi.mock("../today/open", async (original) => ({ ...(await original<object>()), goTo: (workspace: unknown, target: unknown) => void went.to.push([workspace, target]) }));
vi.mock("../today/lifeos", async (original) => ({ ...(await original<object>()), act: async ({ run }: { run: () => Promise<unknown> }) => run() }));

const { View } = await import("./MeetActView");
const { actsOnWords, attentionRows, shortWhen, source, titleTime, waysOf } = await import("./today");
const { TODAY_SOURCES } = await import("../today/sources");
const { todayNow } = await import("../today/store");
const { EventRow } = await import("../agenda/AgendaView");
const { openScheduling, placeOf, targetOf } = await import("./place");

afterEach(() => {
  cleanup();
  went.to = [];
});

/** The drawn words as the host wrote them: the card's non-breaking hyphen and spaces read as plain ones. */
const plain = (text: string | null): string => (text ?? "").replace(/\u00a0/g, " ").replace(/\u2011/g, "-");

const held = (payload: unknown): HeldItem =>
  ({ ref: { at: "host", id: "h1" }, kind: "meet.publish", workspaceId: "ws", sessionId: "s1", sector: "purdue", summary: "Publish the booking page Intro call", verb: "Publish", account: null, state: "waiting", payload, createdAt: 1, decidedBy: null, decidedAt: null }) as unknown as HeldItem;

describe("the held publish", () => {
  it("shows the poll or page in the host's words, whole, as a grid of names and words with no colon", () => {
    const content = [
      "Length: 30 minutes, a Google Meet link made with the meeting.",
      "Length: 1 hr, in person at Room 204.",
      "Before they book: name, email required, address confirmed.",
      "  1. Which team are you with? (Short answer, required)",
      "Booking: guests book right away. Docket sends the booking to your calendar.",
      "Address: meet.example.com/b/intro-call",
    ];
    const { container } = render(<View item={held({ kind: "page", id: "page_1", sector: "purdue", rev: 2, title: "Intro call", content })} env="box" />);
    const grid = container.querySelector('[data-slot="act-payload"]')!;
    expect(grid.tagName).toBe("DL");
    // The name muted in its column, never a label with a colon; a second Length leaves its name cell empty.
    expect([...grid.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Length", "", "Before they book", "Booking", "Address"]);
    for (const dt of grid.querySelectorAll("dt")) expect(dt.className).toContain("text-muted-foreground");
    const words = [...grid.querySelectorAll("dd")].map((dd) => [...dd.querySelectorAll("p")].map((p) => plain(p.textContent)));
    expect(words).toEqual([
      ["30 minutes, a Google Meet link made with the meeting."],
      ["1 hr, in person at Room 204."],
      // The question sits under its line's words, in the same cell.
      ["Name, email required, address confirmed.", "1. Which team are you with? (Short answer, required)"],
      // Words on their own edge start as a sentence does; an address stays as written.
      ["Guests book right away. Docket sends the booking to your calendar."],
      ["meet.example.com/b/intro-call"],
    ]);
    // Hung on the words' edge, its wrap under its own words, not under its number.
    expect(grid.querySelectorAll("dd")[2]!.querySelectorAll("p")[1]!.className).toContain("ps-4 -indent-4");
    // Each line wraps evenly, never one word alone on its last line.
    for (const p of grid.querySelectorAll("p")) expect(p.className).toContain("text-pretty");
  });

  it("keeps every time whole with its unit, a clock with its AM or PM, a month with its day and a count with its noun, and leaves the address as written", () => {
    const content = [
      "When: Dec 14 to 16, 9:00 AM to 5:00 PM, 30 min slots, Central Time.",
      "Length: 1 hr 30 min, to be said later.",
      "Rules: 15 min free before and after, at least 1 day ahead, up to 30 days ahead, at most 4 a day, Central Time.",
      "Changes: they may move or cancel until 12 hr before.",
      "Closes: Fri, Dec 18, 5:00 PM; answers kept 30 days after.",
      "Ends: on Wed, Jun 30 or after 10,000 bookings.",
      "Address: meet.example.com/b/check-in-30-min",
    ];
    const { container } = render(<View item={held({ kind: "poll", id: "poll_1", sector: "purdue", rev: 1, title: "Kickoff", content })} env="box" />);
    const shown = [...container.querySelectorAll('[data-slot="act-payload"] dd p')].map((p) => p.textContent);
    const N = "\u00a0";
    expect(shown).toEqual([
      `Dec${N}14 to 16, 9:00${N}AM to 5:00${N}PM, 30${N}min slots, Central Time.`,
      `1${N}hr${N}30${N}min, to be said later.`,
      `15${N}min free before and after, at least 1${N}day ahead, up to 30${N}days ahead, at most 4${N}a${N}day, Central Time.`,
      `They may move or cancel until 12${N}hr before.`,
      `Fri, Dec${N}18, 5:00${N}PM; answers kept 30${N}days after.`,
      `On Wed, Jun${N}30 or after 10,000${N}bookings.`,
      "meet.example.com/b/check-in-30-min",
    ]);
  });

  it("draws the whole held item as the Outbox does: what Publish does, then the words that say who may answer and whether a booking waits", async () => {
    const { ItemInPlace } = await import("../outbox/HeldDetail");
    const { ACT_VIEWS } = await import("../acts/registry");
    await ACT_VIEWS["meet.publish"].chunk?.load();
    const cases = [
      { kind: "poll" as const, content: ["Asked: Dana Lee (dana@example.com); only they may answer.", "Once public: it takes answers and mails nothing. You pick the time after people answer."] },
      { kind: "page" as const, content: ["Length: 30 minutes, to be said later.", "Booking: each one is a request you approve or decline.", "Mail: none of its own. Your calendar sends invites, updates and cancellations."] },
    ];
    for (const { kind, content } of cases) {
      const item = { ...held({ kind, id: `${kind}_1`, sector: "purdue", rev: 1, title: "Intro call", content }), effect: publishEffect(kind), environmentId: "box", n: 3, why: "pillar", updatedAt: 2 } as never;
      // The detail reads the whole item from its host, as the Outbox does.
      fakeHost((method) => (method === "work.outbox.get" ? item : undefined));
      const { container, unmount } = render(<ItemInPlace item={item} host="The box" />);
      await act(async () => {});
      const paragraphs = [...container.querySelectorAll("p")].map((p) => plain(p.textContent));
      // The sentence first, saying only that the link opens; then the words, whole, which say the rest.
      expect(paragraphs[0]).toBe(publishEffect(kind));
      const facts = [...container.querySelectorAll('[data-slot="act-payload"] > div')].map((d) => plain(`${d.querySelector("dt")!.textContent}: ${d.querySelector("dd")!.textContent}`));
      // The host's words whole, each opening as a sentence on its own edge.
      expect(facts).toEqual(content.map((line) => line.replace(/: ([a-z])/, (_, c: string) => `: ${c.toUpperCase()}`)));
      expect(container.textContent).not.toMatch(/anyone with the link may answer|no further press|mails confirmation codes by itself/);
      unmount();
    }
  });

  it("keeps a note's line breaks, under its name", () => {
    const { container } = render(<View item={held({ kind: "page", id: "page_1", sector: "purdue", rev: 1, title: "Intro call", content: ["Note: Bring your team's roster.\nParking is in Lot B."] })} env="box" />);
    expect(container.querySelector('[data-slot="act-payload"] dt')!.textContent).toBe("Note");
    const note = container.querySelector('[data-slot="act-payload"] dd p')!;
    expect(note.textContent).toBe("Bring your team's roster.\nParking is in Lot B.");
    expect(note.className).toContain("whitespace-pre-line");
  });

  it("takes the generic view for a payload with no words", () => {
    const { container } = render(<View item={held({ kind: "poll", id: "poll_1", sector: "purdue", rev: 1, title: "Captains check-in", content: [] })} env="box" />);
    expect(container.querySelector('[data-slot="act-payload"]')?.textContent ?? "").not.toContain("Booking page");
  });
});

const purdue: TodayWorkspace = { environmentId: "box", workspaceId: "ws", sector: "purdue", name: "Purdue Esports", path: "/w/Purdue", open: true };
const row = (over: Partial<AttentionRow>): AttentionRow => ({ key: "booking.asked:b1", kind: "booking.asked", sector: "purdue", title: "Intro call, Tue, Dec 15, 2:00 PM", at: 100, by: 5000, ref: { table: "meetBookings", id: "b1" }, ...over });

describe("Scheduling on Today", () => {
  const ways = { workspaceOf: (s: string) => (s === "purdue" ? purdue : null), open: vi.fn(), decide: vi.fn(async () => {}), retry: vi.fn(async () => {}) };

  it("is one of Today's sources, a section of its own drawn only while something waits", () => {
    expect(TODAY_SOURCES.map((s) => s.id)).toContain("meet");
    expect(source.section).toEqual({ id: "meet", title: "Scheduling", order: 45, empty: "", fold: 5, lifeos: true, bones: "lines" });
  });

  it("lists a request, a poll everyone answered and a calendar write that waits; never a booked meeting", () => {
    // Local wall-clock times, so the words hold in any zone the suite runs in.
    const local = (d: number, h: number, m = 0): number => new Date(2026, 11, d, h, m).getTime();
    const rows = attentionRows(
      [
        row({ by: local(15, 14) }),
        row({ key: "poll.complete:p1", kind: "poll.complete", title: "Captains check-in", at: local(13, 16, 12), by: undefined, ref: { table: "meetPolls", id: "p1" } }),
        row({ key: "calendar.pending:b2", kind: "calendar.pending", title: "Intro call, Wed, Dec 16, 11:00 AM", at: 200, by: undefined, ref: { table: "meetBookings", id: "b2" } }),
        row({ key: "booking.made:b3", kind: "booking.made" }),
        row({ key: "booking.changed:b4:1", kind: "booking.changed" }),
        // A sector with no job here is left out.
        row({ key: "booking.asked:b5", sector: "ref" }),
      ],
      ways,
      local(14, 10),
    );
    // The time LifeOS words in a title goes to the time column; a poll's is its last answer. Approve ends the row.
    expect(rows.map((r) => [r.key, r.title, r.detail, r.when, r.at, r.acts?.map((a) => a.label) ?? []])).toEqual([
      ["meet:booking.asked:b1", "Intro call", "A request waits for you", "Tue 2:00 PM", local(15, 14), ["Decline", "Approve"]],
      ["meet:poll.complete:p1", "Captains check-in", "Everyone has answered", "Sun 4:12 PM", undefined, []],
      ["meet:calendar.pending:b2", "Intro call", "Not on the calendar yet", "Wed 11:00 AM", undefined, ["Retry"]],
    ]);
    // The request's verbs and the write's Retry act on its time, said in full beside them; the poll's row has none.
    expect(rows.map((r) => r.actsOn ?? null)).toEqual(["Tue 2:00 PM", null, "Wed 11:00 AM"]);
    rows[1]!.open();
    expect(ways.open).toHaveBeenCalledWith(purdue, { poll: "p1" });
  });

  it("tells two requests on one far date apart beside their verbs: the date with its clock, the column keeping the date", () => {
    const local = (d: number, h: number, m = 0): number => new Date(2026, 11, d, h, m).getTime();
    const rows = attentionRows(
      [
        row({ key: "booking.asked:b1", title: "Intro call, Tue, Dec 29, 2:00 PM", by: local(29, 14), ref: { table: "meetBookings", id: "b1" } }),
        row({ key: "booking.asked:b2", title: "Intro call, Tue, Dec 29, 4:00 PM", by: local(29, 16), ref: { table: "meetBookings", id: "b2" } }),
      ],
      ways,
      local(14, 10),
    );
    // At rest the column says the date alone, as every far row's does; beside the verbs, the time they act on whole.
    expect(rows.map((r) => [r.title, r.when, r.actsOn])).toEqual([
      ["Intro call", "Dec 29", "Dec 29, 2:00 PM"],
      ["Intro call", "Dec 29", "Dec 29, 4:00 PM"],
    ]);
    expect(actsOnWords(local(15, 14), local(14, 10))).toBe("Tue 2:00 PM");
    expect(actsOnWords(local(14, 15), local(14, 10))).toBe("3:00 PM");
  });

  it("says a time short enough for the time column: the clock today, the weekday within a week, else the date", () => {
    const now = new Date(2026, 11, 14, 10).getTime();
    expect(shortWhen(new Date(2026, 11, 14, 15).getTime(), now)).toBe("3:00 PM");
    expect(shortWhen(new Date(2026, 11, 18, 9, 30).getTime(), now)).toBe("Fri 9:30 AM");
    expect(shortWhen(new Date(2026, 11, 9, 9, 30).getTime(), now)).toBe("Wed 9:30 AM");
    expect(shortWhen(new Date(2026, 11, 22, 9).getTime(), now)).toBe("Dec 22");
  });

  it("reads LifeOS's time back out of a title, and keeps a title with none whole", () => {
    const now = new Date(2026, 11, 30, 9).getTime();
    expect(titleTime("Intro call, Fri, Jan 1, 9:30 AM", now)).toEqual({ title: "Intro call", at: new Date(2027, 0, 1, 9, 30).getTime() });
    expect(titleTime("Intro call, Tue, Dec 8, 12:00\u202fPM", now)).toEqual({ title: "Intro call", at: new Date(2026, 11, 8, 12).getTime() });
    expect(titleTime("Captains check-in", now)).toEqual({ title: "Captains check-in", at: null });
  });

  it("approves through the session that read the sector, the row leaving at once; opens Scheduling on the booking", async () => {
    const { convex, lifeos } = stand();
    const real = waysOf(() => purdue, () => lifeos);
    await real.decide(row({}), true);
    expect(writesOf(convex, "meet:decide")).toEqual([{ id: "b1", approve: true }]);
    expect(todayNow().leaving.has("meet:booking.asked:b1")).toBe(true);
    await real.retry(row({ kind: "calendar.pending", ref: { table: "meetBookings", id: "b2" } }));
    expect(writesOf(convex, "meet:retry")).toEqual([{ id: "b2" }]);
    real.open(purdue, { booking: "b1" });
    expect(placeOf("ws")).toEqual({ poll: null, page: null, booking: "b1" });
    expect(went.to).toEqual([[purdue, { view: "scheduling" }]]);
  });
});

describe("Agenda's row menu", () => {
  const event = (meet?: unknown) => ({ _id: "e1", title: "Intro call", startsAt: Date.UTC(2026, 11, 15, 20), endsAt: Date.UTC(2026, 11, 15, 20, 30), ...(meet ? { meet } : {}) }) as unknown as AgendaEvent;
  const menu = async (e: AgendaEvent): Promise<string[]> => {
    render(<EventRow event={e} past={false} leave={undefined} clashes={undefined} day={e.startsAt} onPrepare={() => {}} people={[]} workspaceId="ws" environmentId="box" />);
    await act(async () => fireEvent.contextMenu(screen.getByRole("listitem")));
    return (await screen.findAllByRole("menuitem")).map((m) => m.textContent!);
  };

  it("opens the booking a meeting came from in Scheduling", async () => {
    expect(await menu(event({ kind: "booking", id: "b1" }))).toContain("Open booking");
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Open booking" })));
    expect(placeOf("ws")).toEqual({ poll: null, page: null, booking: "b1" });
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "scheduling" });
  });

  it("opens the poll whose pick made it", async () => {
    expect(await menu(event({ kind: "poll", id: "p1" }))).toContain("Open poll");
  });

  it("offers neither on a meeting meet did not make", async () => {
    const rows = await menu(event());
    expect(rows).not.toContain("Open booking");
    expect(rows).not.toContain("Open poll");
  });
});

describe("the way in from a tell", () => {
  it("reads a tell's `at` as the thing it names", () => {
    expect(targetOf("poll:p1")).toEqual({ poll: "p1" });
    expect(targetOf("page:pg1")).toEqual({ page: "pg1" });
    expect(targetOf("booking:b1")).toEqual({ booking: "b1" });
    expect(targetOf("p1")).toEqual({ poll: "p1" });
    expect(targetOf("answer:a1")).toBeNull();
    expect(targetOf(null)).toBeNull();
  });

  it("opens Scheduling on it", () => {
    openScheduling("ws", "page:pg1");
    expect(placeOf("ws")).toEqual({ poll: null, page: "pg1", booking: null });
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "scheduling" });
  });
});
