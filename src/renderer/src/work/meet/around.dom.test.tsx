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
import { stand, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const went = vi.hoisted(() => ({ to: [] as unknown[] }));
vi.mock("../today/open", async (original) => ({ ...(await original<object>()), goTo: (workspace: unknown, target: unknown) => void went.to.push([workspace, target]) }));
vi.mock("../today/lifeos", async (original) => ({ ...(await original<object>()), act: async ({ run }: { run: () => Promise<unknown> }) => run() }));

const { View } = await import("./MeetActView");
const { attentionRows, source, waysOf } = await import("./today");
const { TODAY_SOURCES } = await import("../today/sources");
const { todayNow } = await import("../today/store");
const { EventRow } = await import("../agenda/AgendaView");
const { openScheduling, placeOf, targetOf } = await import("./place");

afterEach(() => {
  cleanup();
  went.to = [];
});

const held = (payload: unknown): HeldItem =>
  ({ ref: { at: "host", id: "h1" }, kind: "meet.publish", workspaceId: "ws", sessionId: "s1", sector: "purdue", summary: "Publish the booking page Intro call", verb: "Publish", account: null, state: "waiting", payload, createdAt: 1, decidedBy: null, decidedAt: null }) as unknown as HeldItem;

describe("the held publish", () => {
  it("shows the poll or page in the host's words, whole, a line each", () => {
    const content = ["Booking page: Intro call", "Lengths: 30 minutes, a Google Meet link made with the meeting", "Before they answer: name, email required, confirmed by a code mailed to it.", "  1. Which team are you with? (short, required)", "Its address will be https://meet.example.com/b/intro-call"];
    const { container } = render(<View item={held({ kind: "page", id: "page_1", sector: "purdue", rev: 2, title: "Intro call", content })} env="box" />);
    const shown = [...container.querySelectorAll('[data-slot="act-payload"] p')];
    expect(shown.map((p) => p.textContent)).toEqual(content.map((l) => l.trim()));
    // A line's own name is muted before its words; a question sits under the gate.
    expect(shown[1]!.querySelector(".text-muted-foreground")!.textContent).toBe("Lengths:");
    expect(shown[3]!.className).toContain("ps-4");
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
    const rows = attentionRows(
      [
        row({}),
        row({ key: "poll.complete:p1", kind: "poll.complete", title: "Captains check-in", at: 300, by: undefined, ref: { table: "meetPolls", id: "p1" } }),
        row({ key: "calendar.pending:b2", kind: "calendar.pending", title: "Intro call, Wed, Dec 16, 11:00 AM", at: 200, by: undefined, ref: { table: "meetBookings", id: "b2" } }),
        row({ key: "booking.made:b3", kind: "booking.made" }),
        row({ key: "booking.changed:b4:1", kind: "booking.changed" }),
        // A sector with no job here is left out.
        row({ key: "booking.asked:b5", sector: "ref" }),
      ],
      ways,
    );
    expect(rows.map((r) => [r.key, r.title, r.detail, r.at, r.acts?.map((a) => a.label) ?? []])).toEqual([
      ["meet:booking.asked:b1", "Intro call, Tue, Dec 15, 2:00 PM", "A request waits for you", 5000, ["Approve", "Decline"]],
      ["meet:poll.complete:p1", "Captains check-in", "Everyone has answered", undefined, []],
      ["meet:calendar.pending:b2", "Intro call, Wed, Dec 16, 11:00 AM", "Not on the calendar yet", undefined, ["Retry"]],
    ]);
    rows[1]!.open();
    expect(ways.open).toHaveBeenCalledWith(purdue, { poll: "p1" });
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
