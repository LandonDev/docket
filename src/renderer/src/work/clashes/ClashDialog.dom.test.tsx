// @vitest-environment jsdom
/** The Clash dialog: the two events and the drive, only the ways out each allows, each way's one step, Send, a refusal in words, and "This is fine". */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Clash, ClashSide } from "@shared/work/clashes";
import { addDays, startOfDay } from "work-kit/views/lib/agenda";
import { formatDayHeading } from "work-kit/views/lib/format";
import { marksOf, NO_MARKS, type ClashMarks } from "./model";

const HOUR = 3_600_000;
/** A day far ahead of any clock this runs on, 1:00 PM. */
const T0 = new Date(2031, 10, 26, 13, 0).getTime();

const wire = vi.hoisted(() => ({ calls: [] as { method: string; params: unknown }[], fail: null as string | null, hold: null as (() => void) | null, reply: null as unknown, lost: null as "timeout" | "closed" | "offline" | null }));
const errors = vi.hoisted(() => ({}) as { TimeoutError: new (method: string, ms: number) => Error; ConnectionLostError: new (message: string) => Error });
vi.mock("../../lib/connection", async (original) => {
  const real = await original<typeof errors>();
  Object.assign(errors, { TimeoutError: real.TimeoutError, ConnectionLostError: real.ConnectionLostError });
  return mocked(real);
});
const mocked = (real: object) => ({
  ...real,
  registry: {
    environment: () => ({ name: "The box" }),
    linkOf: () => ({
      request: (method: string, params: unknown) => {
        wire.calls.push({ method, params });
        if (wire.lost) return Promise.reject(wire.lost === "timeout" ? new errors.TimeoutError(method, 30_000) : new errors.ConnectionLostError(wire.lost === "closed" ? "connection closed" : "not connected"));
        if (wire.fail) return Promise.reject(new Error(wire.fail));
        return new Promise<null>((resolve) => {
          if (wire.hold === null) resolve(wire.reply as null);
          else wire.hold = () => resolve(wire.reply as null);
        });
      },
    }),
  },
});
const marks = vi.hoisted(() => ({ now: null as unknown, asked: [] as unknown[] }));
vi.mock("./mark", () => ({ useClashes: (...asked: unknown[]) => ((marks.asked = asked), marks.now) }));
const lifeos = vi.hoisted(() => ({ attendees: [] as { address: string }[], gone: false, unanswered: false, connecting: false, silent: false, held: null as Promise<unknown> | null, sector: undefined as string | undefined, times: null as { startsAt: number; endsAt: number } | null, title: undefined as string | undefined, earlier: {} as Record<string, unknown> | null }));
vi.mock("../shell/lifeos", async (original) => ({
  ...(await original<object>()),
  useLifeosSession: () => (lifeos.gone || lifeos.connecting ? { environmentId: "box", sector: null, state: lifeos.gone ? "unreachable" : "connecting", client: null, ...(lifeos.unanswered ? { unanswered: true } : {}) } : { environmentId: "box", sector: null, state: "connected", client: { query: (_fn: unknown, args: { id: string }) => lifeos.held ?? (lifeos.silent ? new Promise<never>(() => {}) : Promise.resolve(args.id === "ev_a" ? lifeos.earlier : { attendees: lifeos.attendees, ...(lifeos.sector ? { sector: lifeos.sector } : {}), ...(lifeos.title ? { title: lifeos.title } : {}), ...lifeos.times })) } }),
}));
const toasts = vi.hoisted(() => ({ said: [] as { words: string; action?: { label: string; onClick: () => void } }[] }));
vi.mock("../../components/ui/toaster", () => ({
  loadToast: async () => Object.assign((words: string, opts?: { action?: { label: string; onClick: () => void } }) => void toasts.said.push({ words, ...opts }), { error: (words: string) => void toasts.said.push({ words }) }),
}));
const mail = vi.hoisted(() => ({ drafts: [] as unknown[], to: [] as (string | undefined)[], entered: [] as string[] }));
vi.mock("../mail/mailto", () => ({ writeMail: (draft: unknown, workspaceId?: string) => void (mail.drafts.push(draft), mail.to.push(workspaceId)) }));

// The dialog's rules by the date field's value; the field itself is proven in components/ui and work/dateField.dom.test.tsx.
vi.mock("../../components/ui/date-field", async () => ({ DateField: (await import("../../work/testDateField")).DateFieldStandIn }));
const { ClashDialog } = await import("./ClashDialog");
const { resetLifeos, setLifeosStatus } = await import("../shell/lifeos");
const { openWorkView, workViewNow, workEnterPort } = await import("../../lib/workSwitch");
const { workspaceStore } = await import("../../lib/tcserver/workspaces");
// The later event's job, as the window's catalog holds it: Running late enters it as its rail row would.
const realSnapshot = workspaceStore.getSnapshot();
vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...realSnapshot, workspaces: [{ id: "ws_ref", environmentId: "box", path: "/jobs/ref" }, { id: "ws_life", environmentId: "box", path: "/jobs/life" }] as never });

const side = (eventId: string, title: string, startH: number, hours: number, more: Partial<ClashSide> = {}): ClashSide => ({
  eventId,
  sector: "ref",
  title,
  startsAt: T0 + startH * HOUR,
  endsAt: T0 + (startH + hours) * HOUR,
  can: [],
  ...more,
});
const meeting = (can: ClashSide["can"]) => side("ev_a", "Staff meeting", 0, 2, { sector: "purdue", place: "Cedar Hall, 4 Elm St", can });
const game = (can: ClashSide["can"], more: Partial<ClashSide> = {}) => side("ev_b", "Varsity Basketball", 1, 2, { place: "Maple Ridge High School", workspaceId: "ws_ref", can, ...more });
const overlap = (a = meeting(["decline", "propose"]), b = game(["move", "late"])): Clash => ({ id: "ev_a-ev_b", kind: "overlap", a, b, minutes: 38, miles: 24, measured: true });

const show = (clash: Clash | null, live: ClashMarks = clash ? marksOf({ clashes: [clash], leaves: [] }) : NO_MARKS) => {
  marks.now = live;
  const onClose = vi.fn();
  render(<ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", ...(clash ? { clash } : {}) }} onClose={onClose} />);
  return onClose;
};
const settle = () => act(async () => {});

beforeEach(() => {
  wire.calls.length = 0;
  wire.fail = null;
  wire.hold = null;
  wire.reply = null;
  wire.lost = null;
  toasts.said.length = 0;
  mail.drafts.length = 0;
  mail.to.length = 0;
  mail.entered.length = 0;
  // The window's entry runs the page's own view after it, in its commit (today/open.ts `goTo`).
  workEnterPort.set((path, after) => {
    mail.entered.push(path);
    after?.();
  });
  lifeos.attendees = [];
  lifeos.gone = false;
  lifeos.connecting = false;
  lifeos.silent = false;
  lifeos.held = null;
  lifeos.sector = undefined;
  lifeos.times = null;
  lifeos.title = undefined;
  lifeos.earlier = {};
});
afterEach(() => {
  cleanup();
  resetLifeos();
  openWorkView(null);
});

/** A time field takes what he typed when he leaves it (TimeField). */
const setTime = (label: string, value: string): void => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

describe("the Clash dialog", () => {
  it("names the fact, then the two events in time order with the drive between them", async () => {
    show(overlap());
    await settle();
    const dialog = screen.getByRole("dialog", { name: "Two things at once" });
    const text = dialog.textContent ?? "";
    expect(text.indexOf("Staff meeting")).toBeLessThan(text.indexOf("38 min drive, 24 mi"));
    expect(text.indexOf("38 min drive, 24 mi")).toBeLessThan(text.indexOf("Varsity Basketball"));
    // Each event with its job and where it is.
    expect(within(dialog).getByText("Purdue")).toBeTruthy();
    expect(within(dialog).getByText("Cedar Hall, 4 Elm St")).toBeTruthy();
    expect(within(dialog).getByText("Maple Ridge High School")).toBeTruthy();
  });

  it("reads the fortnight from the earlier event's day, so an event of the pair that moves to another day stays in the read", async () => {
    show(overlap());
    await settle();
    const from = startOfDay(T0);
    expect(marks.asked).toEqual(["box", from, addDays(from, 14)]);
    cleanup();
    // A block of three weeks and a meeting in its third: the read runs through the block's last day, past the fortnight and the meeting's day, so the pair the row showed is in it, and still is when the meeting moves to a later day of the block.
    const block = side("ev_a", "Training", -18 * 24, 20 * 24, { sector: "purdue" });
    show(overlap(block, game([])));
    await settle();
    expect(marks.asked).toEqual(["box", startOfDay(block.startsAt), addDays(startOfDay(block.endsAt), 1)]);
    expect(addDays(startOfDay(block.endsAt), 1)).toBeGreaterThan(addDays(startOfDay(T0), 1));
  });

  it("widens its read when the block grows, so the meeting moved inside the longer block stays a clash", async () => {
    const block = side("ev_a", "Training", -18 * 24, 20 * 24, { sector: "purdue" });
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap(block, game([])) }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap(block, game([]))));
    await settle();
    expect(marks.asked[2]).toBe(addDays(startOfDay(block.endsAt), 1));
    // The block now runs ten days longer, and the dialog shows its new end: the read reaches its new last day.
    const longer = { ...block, endsAt: block.endsAt + 10 * 24 * HOUR };
    rerender(view(overlap(longer, game([]))));
    await settle();
    expect(marks.asked[2]).toBe(addDays(startOfDay(longer.endsAt), 1));
    // The game moves eight days on, inside the longer block: still a clash on screen.
    rerender(view(overlap(longer, { ...game([]), startsAt: T0 + 8 * 24 * HOUR, endsAt: T0 + 8 * 24 * HOUR + 2 * HOUR })));
    await settle();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
    expect(marks.asked[2]).toBe(addDays(startOfDay(longer.endsAt), 1));
  });

  it("shows a long title and a long place whole, wrapped, with no tip a keyboard could not reach", async () => {
    const title = "Quarterly planning and budget review with every department head and the visiting auditors";
    const place = "https://meet.example.com/a-very-long-room-name-with-no-space-to-break-at-anywhere-in-it";
    show(overlap(side("ev_a", title, 0, 2, { sector: "purdue", location: place }), game([])));
    await settle();
    const block = screen.getByRole("group", { name: title });
    for (const text of [title, place]) {
      const line = within(block).getByText(text);
      expect(line.className).toContain("break-words");
      expect(line.className).not.toContain("truncate");
    }
    expect(block.querySelector("[data-slot=tooltip-trigger]")).toBeNull();
  });

  it("offers no way out under an event that is over, and keeps Running late under the later one", async () => {
    // Five minutes after the meeting ended; the game is under way.
    vi.useFakeTimers({ now: T0 + 2 * HOUR + 5 * 60_000, toFake: ["Date"] });
    try {
      show(overlap());
      await settle();
      const ways = [...document.querySelectorAll("[data-way]")].map((b) => b.getAttribute("data-way"));
      expect(ways).toEqual(["b:move", "b:late"]);
      expect(within(screen.getByRole("group", { name: "Staff meeting" })).queryByRole("button")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds a timed step whose pair changed under it: it says so in the sentence's place, sends nothing, and Back gives a fresh offer", async () => {
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap()));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Propose new time…" }));
    const offered = (screen.getByLabelText("From") as HTMLInputElement).value;
    // The game moves an hour later while the step is open.
    const moved = overlap(meeting(["decline", "propose"]), { ...game(["move", "late"]), startsAt: T0 + 2 * HOUR, endsAt: T0 + 4 * HOUR });
    rerender(view(moved));
    await settle();
    const said = document.querySelector("[data-clash-step] [aria-live=polite]")!;
    expect(said.querySelector("span:not(.invisible)")?.textContent).toBe("These events changed. Go back for a new time.");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(document.querySelector("[data-clash-step]")!);
    await settle();
    expect(wire.calls).toEqual([]);
    // What he typed is still his to read; a decline, which names no time, is never held.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Propose new time…" }));
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText("From") as HTMLInputElement).value).not.toBe(offered);
  });

  it("does not hold a step under his own Move when the read shows the moved pair before the host answers", async () => {
    wire.hold = () => {};
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap()));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    // LifeOS has moved the game and still finds a clash; the host has not answered the press yet.
    rerender(view(overlap(meeting(["decline", "propose"]), { ...game(["move", "late"]), startsAt: T0 + 1.5 * HOUR, endsAt: T0 + 3.5 * HOUR })));
    await settle();
    const said = document.querySelector("[data-clash-step] [aria-live=polite]")!;
    expect(said.textContent).toBe("It moves on your calendar.");
    await act(async () => wire.hold?.());
    await settle();
    expect(toasts.said[0]?.words).toBe("Moving Varsity Basketball…");
  });

  it("holds an open step once its event is over, as the list gives such an event no way out", async () => {
    vi.useFakeTimers({ now: T0 + HOUR, toFake: ["Date"] });
    try {
      show(overlap());
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Decline" }));
      fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Could not make it" } });
      // The meeting ends while the step is open; the press comes five minutes on.
      vi.setSystemTime(T0 + 2 * HOUR + 5 * 60_000);
      fireEvent.submit(document.querySelector("[data-clash-step]")!);
      await settle();
      expect(wire.calls).toEqual([]);
      expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Could not make it");
    } finally {
      vi.useRealTimers();
    }
    // Opened after its end by a stale route: the step says so and Send is off.
    cleanup();
    vi.useFakeTimers({ now: T0 + 2 * HOUR + 5 * 60_000, toFake: ["Date"] });
    try {
      const { StepForm } = await import("./ClashDialog");
      render(<StepForm clash={overlap()} step={{ side: "a", way: "decline" }} pending={false} onBack={() => {}} onSend={() => {}} />);
      expect(document.querySelector("[data-clash-step] [aria-live=polite] span:not(.invisible)")?.textContent).toBe("This event is over.");
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
      // Its note stays to be read, not changed; Back still takes him out (council R2-A8).
      expect((screen.getByLabelText("Note") as HTMLTextAreaElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows the same two events under a flipped id: one moves to start first, they still clash, and the step stays on its event", async () => {
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap()));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByRole("group", { name: "Staff meeting" })).toBeTruthy();
    // The game moves to start an hour before the meeting: LifeOS now names the pair game first.
    const first = { ...game(["move", "late"]), startsAt: T0 - HOUR, endsAt: T0 + HOUR };
    rerender(view({ ...overlap(first, meeting(["decline", "propose"])), id: "ev_b-ev_a" }));
    await settle();
    expect(screen.queryByRole("dialog", { name: "No longer a clash" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
    // Still the meeting's decline, and it goes for the meeting.
    expect(screen.getByRole("group", { name: "Staff meeting" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect(wire.calls[0]).toMatchObject({ method: "work.clashes.answer", params: { eventId: "ev_a", way: "decline" } });
  });

  it("says a start beside the dialog's day and an end beside its start: a weekday within three days, a date further off", async () => {
    const times = (title: string) => within(screen.getByRole("group", { name: title })).getByText(/ to /).textContent;
    // A block that began a week before the day the dialog names: both ends dated, never a few hours on the first day.
    show(overlap(side("ev_a", "Training", -7 * 24, 7 * 24 + 2, { sector: "purdue" }), game([])));
    await settle();
    expect(times("Training")).toBe("Nov 19, 1:00 PM to Nov 26, 3:00 PM");
    expect(times("Varsity Basketball")).toBe("2:00 to 4:00 PM");
    cleanup();
    // One that began the night before and runs into the day.
    show(overlap(side("ev_a", "Night shift", -14, 16, { sector: "life" }), game([])));
    await settle();
    expect(times("Night shift")).toBe("Tue 11:00 PM to Wed 3:00 PM");
    cleanup();
    // One wholly on the day before says its day once.
    show({ ...overlap(side("ev_a", "Late call", -16, 2, { sector: "life" }), game([])), kind: "drive", shortBy: 15 });
    await settle();
    expect(times("Late call")).toBe("Tue 9:00 to 11:00 PM");
  });

  it("titles a drive clash with the minutes short, and words an unmeasured drive as about", async () => {
    show({ ...overlap(), kind: "drive", shortBy: 15, measured: false, minutes: 41, miles: 25 });
    await settle();
    const dialog = screen.getByRole("dialog", { name: "About 15 minutes short" });
    expect(within(dialog).getByText("About 40 min, 25 mi")).toBeTruthy();
  });

  it("shows his calendar's words for a place the map only has roughly, and no drive line without one", async () => {
    show({ id: "ev_a-ev_b", kind: "overlap", a: side("ev_a", "Staff meeting", 0, 2, { place: "Cedar Falls, IN", location: "Cedar Hall, Cedar Falls, IN", rough: "town" }), b: game([]) });
    await settle();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Cedar Hall, Cedar Falls, IN")).toBeTruthy();
    expect(within(dialog).queryByText("Cedar Falls, IN")).toBeNull();
    expect(dialog.querySelector("[data-clash-drive]")?.textContent).toBe("");
  });

  it("offers under each event only the ways out it allows", async () => {
    show(overlap());
    await settle();
    const ways = [...document.querySelectorAll("[data-way]")].map((b) => `${b.getAttribute("data-way")} ${b.textContent}`);
    expect(ways).toEqual(["a:decline Decline", "a:propose Propose new time…", "b:move Move…", "b:late Running late…"]);
    // Each event is a group by its name, so a verb under it says whose it is.
    expect(within(screen.getByRole("group", { name: "Staff meeting" })).getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Varsity Basketball" })).queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it("offers Running late only on the later event, and only where Mail can open for its job", async () => {
    show(overlap(meeting(["late"]), game(["late"], { workspaceId: undefined })));
    await settle();
    expect(document.querySelectorAll("[data-way]")).toHaveLength(0);
  });

  it("declines with his note as his own press, then closes with a toast", async () => {
    const onClose = show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    // The step shows the event and what goes before Send.
    const step = document.querySelector("[data-clash-step='a:decline']")!;
    expect(step.textContent).toContain("Its organizer is told you declined.");
    expect(step.textContent).not.toContain("Varsity Basketball");
    expect(step.querySelector("input[type=time]")).toBeNull();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: " At a game then " } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect(wire.calls).toEqual([{ method: "work.clashes.answer", params: { eventId: "ev_a", way: "decline", comment: "At a game then" } }]);
    expect(toasts.said.map((t) => t.words)).toEqual(["Declining Staff meeting…"]);
    await settle();
    expect(onClose).toHaveBeenCalled();
  });

  it("fills a proposal for the earlier event with the latest time that still ends a drive before the later one", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Propose new time…" }));
    // The game starts at 2:00 and the drive is 38 minutes: the two-hour meeting is offered 11:15 to 1:15.
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("2031-11-26");
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("11:15 AM");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("1:15 PM");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect(wire.calls[0]).toEqual({ method: "work.clashes.answer", params: { eventId: "ev_a", way: "propose", start: T0 - 105 * 60_000, end: T0 + 15 * 60_000, seen: [{ eventId: "ev_a", startsAt: T0, endsAt: T0 + 2 * HOUR, location: "", guests: false }, { eventId: "ev_b", startsAt: T0 + HOUR, endsAt: T0 + 3 * HOUR, location: "", guests: false }] } });
    expect(toasts.said[0]?.words).toBe("Proposing a new time for Staff meeting…");
  });

  it("fills a move of the later event with the first quarter hour after the earlier one that the drive allows, and takes a span past midnight", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    // The meeting ends at 3:00 and the drive is 38 minutes: 3:45 for the game's two hours.
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("3:45 PM");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("5:45 PM");
    expect(screen.queryByText("Next day")).toBeNull();
    setTime("From", "23:30");
    setTime("To", "01:00");
    expect(screen.getByText("Next day")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(wire.calls[0]).toEqual({ method: "work.clashes.answer", params: { eventId: "ev_b", way: "move", start: T0 + 10.5 * HOUR, end: T0 + 12 * HOUR, seen: [{ eventId: "ev_a", startsAt: T0, endsAt: T0 + 2 * HOUR, location: "", guests: false }, { eventId: "ev_b", startsAt: T0 + HOUR, endsAt: T0 + 3 * HOUR, location: "", guests: false }] } });
  });

  it("moves his own event to the time he sets, with no note to send", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    expect(screen.queryByLabelText("Note")).toBeNull();
    setTime("From", "18:00");
    setTime("To", "19:30");
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(wire.calls[0]).toEqual({ method: "work.clashes.answer", params: { eventId: "ev_b", way: "move", start: T0 + 5 * HOUR, end: T0 + 6.5 * HOUR, seen: [{ eventId: "ev_a", startsAt: T0, endsAt: T0 + 2 * HOUR, location: "", guests: false }, { eventId: "ev_b", startsAt: T0 + HOUR, endsAt: T0 + 3 * HOUR, location: "", guests: false }] } });
  });

  it("says a move is done only when the host wrote it in LifeOS; one handed to a calendar's sender is under way", async () => {
    wire.reply = { queued: false };
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(toasts.said[0]?.words).toBe("Moved Varsity Basketball");
    cleanup();
    toasts.said.length = 0;
    wire.reply = { queued: true };
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(toasts.said[0]?.words).toBe("Moving Varsity Basketball…");
  });

  it("refuses times that cannot be, in words, before asking anything", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    setTime("To", (screen.getByLabelText("From") as HTMLInputElement).value);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("It must end after it starts");
    expect(wire.calls).toEqual([]);
    // An edit takes the words away; a day already gone is refused the same way.
    setTime("To", "23:00");
    expect(screen.getByRole("alert").textContent).toBe("");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2020-01-01" } });
    setTime("From", "09:00");
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("That time has passed");
    expect(wire.calls).toEqual([]);
  });

  it("sends no second act when a Send left and got no answer: it says so, Send stays off, and Back gives the step afresh", async () => {
    for (const lost of ["timeout", "closed"] as const) {
      wire.lost = lost;
      show(overlap());
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Decline" }));
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await settle();
      expect(screen.getByRole("alert").textContent).toBe("The host did not confirm the send. Check the calendar before trying again.");
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.submit(document.querySelector("[data-clash-step]")!);
      await settle();
      expect(wire.calls).toHaveLength(1);
      // Back, and the way out again: a fresh step he may send from, once he has looked.
      wire.lost = null;
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fireEvent.click(screen.getByRole("button", { name: "Decline" }));
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
      cleanup();
      wire.calls.length = 0;
    }
    // A request that never left sent nothing: the words are the link's, and Send is his again.
    wire.lost = "offline";
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Not connected");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("never says Nothing was sent after a Send that got no answer: the clash may be gone because the decline went", async () => {
    wire.lost = "timeout";
    const view = (live: ClashMarks) => {
      marks.now = live;
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    // LifeOS queued the decline and dropped the clash; the host's answer was lost.
    rerender(view(marksOf({ clashes: [], leaves: [] })));
    await settle();
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    const step = document.querySelector("[data-clash-step]")!;
    expect(step.textContent).not.toContain("Nothing was sent.");
    expect(step.querySelector("[aria-live=polite]")?.textContent).toBe("Its organizer is told you declined.");
    expect(screen.getByRole("alert").textContent).toBe("The host did not confirm the send. Check the calendar before trying again.");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says so when the pair changed a moment before This is fine, and marks nothing fine", async () => {
    wire.fail = "These events changed. Look at them again first.";
    const onClose = show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "This is fine" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("These events changed. Look at them again first.");
    expect(toasts.said).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "This is fine" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps a refusal in the dialog in LifeOS's words", async () => {
    wire.fail = "this calendar's Google account must be connected again";
    const onClose = show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    // Said aloud too: the refusal is an alert.
    expect(screen.getByRole("alert").textContent).toBe("This calendar's Google account must be connected again");
    expect(onClose).not.toHaveBeenCalled();
    expect(toasts.said).toEqual([]);
    // Send is his to press again.
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("holds Send and Back while the answer is on its way", async () => {
    wire.hold = () => {};
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect((document.querySelector("[data-dialog-confirm]") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => wire.hold?.());
    expect(toasts.said).toHaveLength(1);
  });

  it("goes back to the two events from a step, with focus on the way it came from", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Propose new time…" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await settle();
    expect(screen.getByText("Varsity Basketball")).toBeTruthy();
    expect(document.activeElement?.getAttribute("data-way")).toBe("a:propose");
  });

  it("opens Mail's composer for Running late, to the people on the later event, with one line", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }, { address: "room-204" }];
    const onClose = show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(workViewNow()).toEqual({ workspaceId: "ws_ref", view: "mail" });
    // An hour shared and a 38 minute drive.
    expect(mail.drafts).toEqual([{ to: ["dana@example.com"], cc: [], bcc: [], subject: "Running late: Varsity Basketball", body: "I'm running about 98 minutes late." }]);
    expect(wire.calls).toEqual([]);
    await settle();
    expect(onClose).toHaveBeenCalled();
  });

  it("enters the later event's job before its Mail opens, and binds the draft to that job's mailbox, from another job's Agenda", async () => {
    // The window is on Purdue's Agenda; the game is Ref's.
    openWorkView({ workspaceId: "ws_purdue", view: "agenda" });
    lifeos.attendees = [{ address: "dana@example.com" }];
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.entered).toEqual(["/jobs/ref"]);
    expect(workViewNow()).toEqual({ workspaceId: "ws_ref", view: "mail" });
    expect(mail.to).toEqual(["ws_ref"]);
  });

  it("drafts nothing when the later job's workspace is not on this host, and says so", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    show(overlap(meeting(["decline", "propose"]), game(["move", "late"], { workspaceId: "ws_gone" })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(mail.entered).toEqual([]);
    expect(screen.getByText("This job's workspace is not on this host")).toBeTruthy();
  });

  it("drafts nothing when the people's reply has the later event at another time than the screen: no old minutes", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    // The reply already has the game an hour later; the dialog still shows it at 2:00.
    lifeos.times = { startsAt: T0 + 2 * HOUR, endsAt: T0 + 4 * HOUR };
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(workViewNow()).toBeNull();
    // The same times in the reply draft as before.
    lifeos.times = { startsAt: T0 + HOUR, endsAt: T0 + 3 * HOUR };
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toHaveLength(1);
  });

  it("counts an end taken away as an hour on, as the clash rule does: drafts nothing for it, and drafts for an event that never had one", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    // Shown 2:00 to 4:00; the reply has the same start and no end, which the rule runs to 3:00.
    lifeos.times = { startsAt: T0 + HOUR } as never;
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    cleanup();
    // A game with no end in either read: the clash ran it an hour, and the reply agrees.
    show(overlap(meeting(["decline", "propose"]), game(["move", "late"], { endsAt: T0 + 2 * HOUR })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toHaveLength(1);
  });

  it("names the event in the subject as LifeOS has it now, when the reply has a rename the screen has yet to draw", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    lifeos.title = "JV Basketball";
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    // The screen still says Varsity Basketball.
    expect(mail.drafts).toEqual([expect.objectContaining({ subject: "Running late: JV Basketball" })]);
  });

  it("reads the earlier event again too: its end or its place moved, and nothing is drafted from the old minutes", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    // 1:00 to 3:00 against 2:00 to 4:00, no drive: an hour late. The meeting now ends at 2:15, which the screen has not drawn.
    const plain = (): Clash => ({ id: "ev_a-ev_b", kind: "overlap", a: meeting(["decline", "propose"]), b: game(["move", "late"]) });
    lifeos.earlier = { startsAt: T0, endsAt: T0 + 75 * 60_000 };
    show(plain());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect((screen.getByRole("button", { name: "Running late…" }) as HTMLButtonElement).disabled).toBe(false);
    // Its place moved: another drive.
    lifeos.earlier = { startsAt: T0, endsAt: T0 + 2 * HOUR, location: "Armory, 812 3rd St" };
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    // As the screen has it: drafted, an hour late.
    lifeos.earlier = { startsAt: T0, endsAt: T0 + 2 * HOUR };
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([expect.objectContaining({ body: "I'm running about 60 minutes late." })]);
  });

  it("drafts nothing when the fresh reply shows he declined the earlier meeting, and says why", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    // Declined in Google; the times and place are as the screen has them, and the live read has not cleared the pair.
    lifeos.earlier = { startsAt: T0, endsAt: T0 + 2 * HOUR, myResponse: "declined" };
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(screen.getByText("You declined Staff meeting, so this is no longer a clash")).toBeTruthy();
    // A later event made all day no longer counts either.
    lifeos.earlier = {};
    lifeos.times = { allDay: true } as never;
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(screen.getByText("This is no longer a clash")).toBeTruthy();
  });

  it("says in one line why nothing was drafted when a fresh reply disagrees with the screen", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    lifeos.earlier = { startsAt: T0, endsAt: T0 + 75 * 60_000 };
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(screen.getByText("These events changed. Look at them again")).toBeTruthy();
  });

  it("says the event is gone when the later one was deleted while its people were read", async () => {
    show(overlap());
    await settle();
    lifeos.held = Promise.resolve(null);
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(screen.getByText("That event is no longer in LifeOS")).toBeTruthy();
    expect(screen.queryByText("Nobody on this event has an address")).toBeNull();
  });

  it("says with a move whether the step told of guests, so the host can refuse one a guest was added to since", async () => {
    show(overlap(meeting(["decline", "propose"]), game(["move", "late"], { guests: true })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await settle();
    expect((wire.calls[0]?.params as { seen: { guests: boolean }[] }).seen.map((s) => s.guests)).toEqual([false, true]);
  });

  it("quiets the clash with This is fine, and Undo brings it back", async () => {
    const onClose = show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "This is fine" }));
    await settle();
    // What he saw goes with the press: each event's times and its calendar's words for the place, when it has them.
    const seen = [
      { eventId: "ev_a", startsAt: T0, endsAt: T0 + 2 * HOUR },
      { eventId: "ev_b", startsAt: T0 + HOUR, endsAt: T0 + 3 * HOUR },
    ];
    expect(wire.calls).toEqual([{ method: "work.clashes.waive", params: { id: "ev_a-ev_b", on: true, seen } }]);
    expect(toasts.said[0]?.words).toBe("Marked as fine");
    toasts.said[0]?.action?.onClick();
    await settle();
    expect(wire.calls[1]).toEqual({ method: "work.clashes.waive", params: { id: "ev_a-ev_b", on: false } });
    await settle();
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the clash on screen when his own press ends it, and never turns to No longer a clash as it closes", async () => {
    wire.hold = () => {};
    const view = (live: ClashMarks) => {
      marks.now = live;
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "This is fine" }));
    // LifeOS drops the clash from the live read before the host has answered the press.
    rerender(view(marksOf({ clashes: [], leaves: [] })));
    await settle();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
    await act(async () => wire.hold?.());
    await settle();
    expect(screen.queryByRole("dialog", { name: "No longer a clash" })).toBeNull();
    expect(toasts.said[0]?.words).toBe("Marked as fine");
  });

  it("keeps a step he is typing in when the calendar settles the clash meanwhile: it says so, sends nothing, and Back shows the clash is gone", async () => {
    const view = (live: ClashMarks) => {
      marks.now = live;
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "At a game then, sorry" } });
    expect(document.querySelector("[data-clash-step] [aria-live=polite]")?.textContent).toBe("Its organizer is told you declined.");
    const day = formatDayHeading(startOfDay(overlap().b.startsAt));
    expect(screen.getByRole("dialog").textContent).toContain(day);
    rerender(view(marksOf({ clashes: [], leaves: [] })));
    await settle();
    // What he typed is still there to read or copy.
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("At a game then, sorry");
    // The title follows the read, so the top and the foot of the step say one thing.
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    // The line that said what would go is the one that now says nothing went, and the day under the title stays.
    const said = document.querySelector("[data-clash-step] [aria-live=polite]")!;
    expect(said.querySelector("span:not(.invisible)")?.textContent).toBe("Nothing was sent.");
    // The first sentence keeps its lines, unseen and unread, so the fields under it do not move.
    expect(said.querySelector("span.invisible")?.textContent).toBe("Its organizer is told you declined.");
    expect(screen.getByRole("dialog").textContent).toContain(day);
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(document.querySelector("[data-clash-step]")!);
    await settle();
    expect(wire.calls).toEqual([]);
    // A read that then fails, or is out again, says nothing new: Send stays off and the old pair does not come back.
    rerender(view({ ...NO_MARKS, failed: "LifeOS did not answer" }));
    await settle();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(view(NO_MARKS));
    await settle();
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await settle();
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
  });

  it("locks a step's fields while Send is out, so what goes is what shows", async () => {
    wire.hold = () => {};
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Propose new time…" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    for (const label of ["Day", "From", "To", "Note"]) expect((screen.getByLabelText(label) as HTMLInputElement).disabled, label).toBe(true);
    await act(async () => wire.hold?.());
  });

  it("says that a move of an event with guests is mailed to them", async () => {
    show(overlap(meeting([]), game(["move"], { guests: true })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    expect(document.querySelector("[data-clash-step='b:move']")?.textContent).toContain("It moves on your calendar, and its guests are told the new time.");
  });

  it("holds the session's line in Running late's place while LifeOS is down, the computer named, and keeps the other ways", async () => {
    // Council round 6 (Sol P1): a press that could only fail is not offered; the line and its Retry stand in its place.
    lifeos.gone = true;
    const onClose = show(overlap());
    await settle();
    expect(screen.queryByRole("button", { name: "Running late…" })).toBeNull();
    expect(document.querySelector("[data-late-down]")?.textContent).toContain("LifeOS did not answer");
    expect(document.querySelector("[data-late-down]")?.querySelector("button")?.textContent).toBe("Retry");
    expect(screen.getByRole("button", { name: "Move…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "This is fine" })).toBeTruthy();
    expect(mail.drafts).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    // The host's own silence names the computer, as the frame's line does.
    cleanup();
    lifeos.unanswered = true;
    show(overlap());
    await settle();
    expect(screen.queryByRole("button", { name: "Running late…" })).toBeNull();
    expect(document.querySelector("[data-late-down]")?.textContent).toContain("The box did not answer");
    lifeos.unanswered = false;
  });

  it("offers none of the host's writes while the host's LifeOS is down: one line with the computer named in their place", async () => {
    // Council round 9 (Sol Tasks 1, P1): Decline, a time, a move and This is fine all run on the host through its own session.
    setLifeosStatus("box", { lifeos: { state: "signed-out" }, keys: [] } as never);
    show(overlap());
    await settle();
    for (const name of ["Decline", "Propose new time…", "Move…", "Running late…", "This is fine"]) expect(screen.queryByRole("button", { name })).toBeNull();
    const lines = document.querySelectorAll("[data-session-down]");
    expect(lines).toHaveLength(1);
    expect(lines[0].hasAttribute("data-host-down")).toBe(true);
    expect(lines[0].textContent).toContain("Not signed in to LifeOS on the box");
    // Back: the ways out are his again, with no press.
    act(() => setLifeosStatus("box", { lifeos: { state: "connected" }, keys: [] } as never));
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "This is fine" })).toBeTruthy();
    expect(document.querySelector("[data-host-down]")).toBeNull();
  });

  it("offers none of the host's writes while its link is down, though LifeOS last said connected: the link's line in their place (council R1-A25)", async () => {
    const { registry: links } = await import("../../lib/connection/registry");
    const { IDLE_STATUS } = await import("../../lib/connection/types");
    let transport: "open" | "offline" = "open";
    const status = vi.spyOn(links, "statusOf").mockImplementation(() => ({ ...IDLE_STATUS, transport, attempts: 1 }));
    const named = vi.spyOn(links, "environment").mockReturnValue({ name: "The box" } as never);
    try {
      show(overlap());
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Decline" }));
      fireEvent.change(screen.getByLabelText("Note"), { target: { value: "At a game then" } });
      transport = "offline";
      act(() => setLifeosStatus("box", { lifeos: { state: "connected" }, keys: [] } as never));
      // An open step keeps his words, says the link's state, and holds Send.
      expect(document.querySelector("[data-clash-step] [data-link-down]")?.textContent).toBe("The box is offline");
      expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("At a game then");
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
      // Back on the pair: no way out and no This is fine, one line.
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      for (const name of ["Decline", "Propose new time…", "Move…", "Running late…", "This is fine"]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(document.querySelectorAll("[data-link-down]")).toHaveLength(1);
      transport = "open";
      act(() => setLifeosStatus("box", { lifeos: { state: "connected" }, keys: [] } as never));
      expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
      expect(document.querySelector("[data-link-down]")).toBeNull();
    } finally {
      status.mockRestore();
      named.mockRestore();
    }
  });

  it("keeps an open step's note when the host's LifeOS drops, says the line and holds Send until it is back", async () => {
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "At a game then" } });
    act(() => setLifeosStatus("box", { lifeos: { state: "unreachable" }, keys: [] } as never));
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("At a game then");
    expect(document.querySelector("[data-clash-step] [data-host-down]")?.textContent).toContain("LifeOS did not answer the box");
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.submit(send.closest("form")!);
    await settle();
    expect(wire.calls.filter((c) => c.method === "work.clashes.answer")).toEqual([]);
    act(() => setLifeosStatus("box", { lifeos: { state: "connected" }, keys: [] } as never));
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await settle();
    expect(wire.calls).toContainEqual({ method: "work.clashes.answer", params: { eventId: "ev_a", way: "decline", comment: "At a game then" } });
  });

  it("holds every way out while the host's LifeOS is still connecting: the one wait with no press, an open step's text kept and Send held until connected", async () => {
    // Council round 11 (Sol Tasks 1, P1): connecting goes through the same gate as the down states.
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "At a game then" } });
    act(() => setLifeosStatus("box", { lifeos: { state: "unreachable" }, keys: [] } as never));
    // Out of the down state, into connecting: still held, the text kept.
    act(() => setLifeosStatus("box", { lifeos: { state: "connecting" }, keys: [] } as never));
    const wait = document.querySelector("[data-clash-step] [data-host-down]")!;
    expect(wait.textContent).toBe("LifeOS is still connecting on the box");
    expect(wait.querySelector("button")).toBeNull();
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("At a game then");
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.submit(send.closest("form")!);
    await settle();
    expect(wire.calls.filter((c) => c.method === "work.clashes.answer")).toEqual([]);
    // Back to the pair: no way out is offered while it connects.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    for (const name of ["Decline", "Propose new time…", "Move…", "Running late…", "This is fine"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(document.querySelectorAll("[data-host-down]")).toHaveLength(1);
    expect(document.querySelector("[data-host-down]")?.textContent).toBe("LifeOS is still connecting on the box");
    act(() => setLifeosStatus("box", { lifeos: { state: "connected" }, keys: [] } as never));
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(document.querySelector("[data-host-down]")).toBeNull();
  });

  it("lets go of Running late when LifeOS never answers: ten seconds on it says so and Close works again", async () => {
    vi.useFakeTimers();
    try {
      lifeos.silent = true;
      show(overlap());
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
      await settle();
      // The read is out: the dialog holds, as it does for any press.
      const closes = () => screen.getAllByRole("button", { name: "Close" }).map((b) => (b as HTMLButtonElement).disabled);
      expect(closes()).toEqual([true, true]);
      await act(async () => void vi.advanceTimersByTime(10_000));
      expect(screen.getByRole("alert").textContent).toBe("LifeOS did not answer the box");
      // The header's and the foot's both work again.
      expect(closes()).toEqual([false, false]);
      expect(mail.drafts).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drafts nothing when the pair changes while Running late reads the people: the press is his again on the pair as it is", async () => {
    let answer: (value: { attendees: { address: string }[] }) => void = () => {};
    lifeos.held = new Promise((resolve) => (answer = resolve));
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap()));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    // The meeting's end moves from 3:00 to 2:10 while the people are read: he is no longer an hour late.
    rerender(view(overlap({ ...meeting(["decline", "propose"]), endsAt: T0 + 70 * 60_000 }, game(["move", "late"]))));
    await act(async () => answer({ attendees: [{ address: "dana@example.com" }] }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect((screen.getByRole("button", { name: "Running late…" }) as HTMLButtonElement).disabled).toBe(false);
    // Pressed again, it drafts for the pair as it is: ten minutes shared and the 38 minute drive, where it was 98.
    lifeos.held = null;
    lifeos.attendees = [{ address: "dana@example.com" }];
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([expect.objectContaining({ body: "I'm running about 48 minutes late." })]);
  });

  it("drafts nothing when the clash goes away while Running late reads the people, and says it is gone", async () => {
    let answer: (value: { attendees: { address: string }[] }) => void = () => {};
    lifeos.held = new Promise((resolve) => (answer = resolve));
    const view = (live: ClashMarks) => {
      marks.now = live;
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    // The meeting moves clear of the game while the people are read. The pair stays on screen for the wait itself.
    rerender(view(marksOf({ clashes: [], leaves: [] })));
    await settle();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
    await act(async () => answer({ attendees: [{ address: "dana@example.com" }] }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector("[data-dialog-cancel]"));
  });

  it("drafts nothing when the later event changes job while Running late reads the people: Mail would open under the old job", async () => {
    let answer: (value: { attendees: { address: string }[] }) => void = () => {};
    lifeos.held = new Promise((resolve) => (answer = resolve));
    const view = (clash: Clash) => {
      marks.now = marksOf({ clashes: [clash], leaves: [] });
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(overlap()));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    // The game is filed under Life while the people load; its times and drive are as they were.
    rerender(view(overlap(meeting(["decline", "propose"]), game(["move", "late"], { sector: "life", workspaceId: "ws_life" }))));
    await act(async () => answer({ attendees: [{ address: "dana@example.com" }] }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(workViewNow()).toBeNull();
    expect((screen.getByRole("button", { name: "Running late…" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("reads the event's job from the people's reply too, which may be ahead of the screen: a job that changed drafts nothing", async () => {
    lifeos.attendees = [{ address: "dana@example.com" }];
    // The reply already says Life; the dialog still shows the game under Ref.
    lifeos.sector = "life";
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toEqual([]);
    expect(workViewNow()).toBeNull();
    // The same job in the reply drafts as before.
    lifeos.sector = "ref";
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(mail.drafts).toHaveLength(1);
    expect(workViewNow()).toEqual({ workspaceId: "ws_ref", view: "mail" });
  });

  it("drafts nothing when the later event ends while Running late reads the people", async () => {
    let answer: (value: { attendees: { address: string }[] }) => void = () => {};
    lifeos.held = new Promise((resolve) => (answer = resolve));
    vi.useFakeTimers({ now: T0 + 3 * HOUR - 5_000, toFake: ["Date"] });
    try {
      show(overlap());
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
      await settle();
      // The game ends five seconds on; the people arrive after that.
      vi.setSystemTime(T0 + 3 * HOUR + 2_000);
      await act(async () => answer({ attendees: [{ address: "dana@example.com" }] }));
      await settle();
      expect(mail.drafts).toEqual([]);
      expect(screen.getAllByRole("button", { name: "Close" }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts focus on Close when Back finds the way he came from gone", async () => {
    vi.useFakeTimers({ now: T0 + HOUR, toFake: ["Date"] });
    try {
      const view = (live: ClashMarks) => {
        marks.now = live;
        return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
      };
      const { rerender } = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Decline" }));
      // The meeting ends while the step is open: Back finds no Decline to return to.
      vi.setSystemTime(T0 + 2 * HOUR + 60_000);
      rerender(view(marksOf({ clashes: [overlap()], leaves: [] })));
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await settle();
      expect(document.activeElement).toBe(document.querySelector("[data-dialog-cancel]"));
      // And when the clash is gone altogether, the gone state's Close takes it.
      cleanup();
      const again = render(view(marksOf({ clashes: [overlap()], leaves: [] })));
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Move…" }));
      again.rerender(view(marksOf({ clashes: [], leaves: [] })));
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await settle();
      expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
      expect(document.activeElement).toBe(document.querySelector("[data-dialog-cancel]"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("says LifeOS is still connecting when Running late is pressed in that wait, never that he is signed out", async () => {
    lifeos.connecting = true;
    show(overlap());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Running late…" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("LifeOS is still connecting on the box");
    expect(mail.drafts).toEqual([]);
  });

  it("reads the clash by its id when the opener did not hand it over: bones, then the clash", async () => {
    show(null);
    await settle();
    const reading = screen.getByRole("dialog", { name: "Clash" });
    // The two events drawn from sample words, unseen and inert; no bone drawn by hand.
    const drawing = reading.querySelector("[data-region]:not([data-inline])[data-bones] [skullet-loading]")!;
    expect(drawing.getAttribute("aria-hidden")).toBe("true");
    expect(drawing.textContent).toContain("Budget review");
    expect(reading.querySelector("[data-slot=skeleton]")).toBeNull();
    // The day line and each event's ways out hold their places, so the dialog does not grow when the clash lands.
    expect(reading.querySelector("[data-region][data-inline] [skullet-loading]")!.textContent).toBe("Thursday, November 26");
    expect(drawing.querySelectorAll("[data-ways-bone]")).toHaveLength(2);
    // The bones are for the eye; a screen reader hears the wait in words, once they show.
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Reading the clash…"));
    cleanup();
    show(null, marksOf({ clashes: [overlap()], leaves: [] }));
    await settle();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
  });

  it("says so once the two no longer clash, in its title alone", async () => {
    show(overlap(), marksOf({ clashes: [], leaves: [] }));
    await settle();
    const dialog = screen.getByRole("dialog", { name: "No longer a clash" });
    expect(dialog.textContent).not.toContain("no longer clash.");
    expect(document.querySelectorAll("[data-way]")).toHaveLength(0);
    expect(within(dialog).queryByRole("button", { name: "This is fine" })).toBeNull();
    expect(dialog.querySelector("[data-dialog-cancel]")?.textContent).toBe("Close");
  });

  it("keeps a clash it has seen gone as gone when a later read fails, never bringing back the opener's old copy", async () => {
    const view = (live: ClashMarks) => {
      marks.now = live;
      return <ClashDialog ask={{ id: "ev_a-ev_b", environmentId: "box", clash: overlap() }} onClose={() => {}} />;
    };
    const { rerender } = render(view(marksOf({ clashes: [], leaves: [] })));
    await settle();
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    rerender(view({ ...NO_MARKS, failed: "LifeOS did not answer" }));
    await settle();
    expect(screen.getByRole("dialog", { name: "No longer a clash" })).toBeTruthy();
    expect(document.querySelectorAll("[data-way]")).toHaveLength(0);
    // A fresh read that holds the pair again brings it back.
    rerender(view(marksOf({ clashes: [overlap()], leaves: [] })));
    await settle();
    expect(screen.getByRole("dialog", { name: "Two things at once" })).toBeTruthy();
  });

  it("says why when the read failed and the opener handed nothing over, with no bones left waiting", async () => {
    show(null, { ...NO_MARKS, failed: "LifeOS did not answer" });
    await settle();
    const dialog = screen.getByRole("dialog", { name: "Clash" });
    expect(within(dialog).getByRole("alert").textContent).toBe("LifeOS did not answer");
    expect(dialog.querySelector("[data-region][data-bones]")).toBeNull();
  });

  it("says a read the session's drop failed as the session's line, the computer named, with its press (council round 9's walk)", async () => {
    lifeos.gone = true;
    show(null, { ...NO_MARKS, failed: "LifeOS did not answer the box" });
    await settle();
    const line = screen.getByRole("dialog", { name: "Clash" }).querySelector("[data-read-down]")!;
    expect(line.textContent).toContain("LifeOS did not answer the box");
    expect(line.querySelector("button")?.textContent).toBe("Retry");
  });

  it("names the weekday of a time that is not on the day the dialog names", async () => {
    const night = side("ev_a", "Late game", -3, 2, { sector: "ref" });
    const morning = side("ev_b", "Breakfast", 20, 1, { sector: "life" });
    show({ id: "ev_a-ev_b", kind: "drive", a: night, b: morning, minutes: 30, measured: true, shortBy: 5 });
    await settle();
    const day = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(night.startsAt);
    expect(screen.getByRole("group", { name: "Late game" }).textContent).toContain(`${day} `);
    expect(screen.getByRole("group", { name: "Breakfast" }).textContent).not.toContain(new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(morning.startsAt));
  });

  it("drops the country every map name ends in", async () => {
    show(overlap(meeting([]), game([], { place: "Maple Ridge High School, 12 Oak St, Riverton, IN 47906, United States" })));
    await settle();
    expect(screen.getByText("Maple Ridge High School, 12 Oak St, Riverton, IN 47906")).toBeTruthy();
  });
});
