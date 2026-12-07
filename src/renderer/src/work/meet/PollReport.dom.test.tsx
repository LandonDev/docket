// @vitest-environment jsdom
/**
 * A poll's report: the best times in order with who each fits and the must-attend person it loses; the grid with
 * his busy time hatched and its legend; a person or a time pressed lights on it; Link and Nudge; More's Copy as a
 * table, Close and Reopen; and Pick, its ticks by the rule, a days poll's start and a weekly poll's first date.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instantIn, type PollReport } from "@shared/work/meet";
import { workSwitch } from "../../lib/workSwitch";
import { AT, DAYS_REPORT, POLL, RANKED, REPORT, ROWS, WEEKLY_REPORT } from "./samples";
import { fakeHost, stand, viewProps, writesOf } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const mail = vi.hoisted(() => ({ drafts: [] as unknown[] }));
vi.mock("../mail/mailto", async (original) => ({ ...(await original<object>()), writeMail: (draft: unknown) => void mail.drafts.push(draft) }));
const picked = vi.hoisted(() => ({ follows: [] as unknown[][] }));
vi.mock("./data", async (original) => ({ ...(await original<object>()), followPick: (...args: unknown[]) => void picked.follows.push(args) }));

const { ReportBody, ReportHead, standWords } = await import("./PollReport");
const { moveWords, pickTold, pickWords } = await import("./PickDialog");

beforeEach(() => {
  vi.setSystemTime(AT(0, 10));
  mail.drafts = [];
  fakeHost((method) => (method === "work.meet.origin" ? { origin: "https://meet.example.com" } : undefined));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
});

/** The report over a LifeOS whose calendar change for the pick is written, unless `op` says another state (`"unread"`: not answered yet). */
function body(report: PollReport = REPORT, op: unknown = { kind: "create", status: "done" }) {
  const { convex, lifeos } = stand({ "meet:report": report, "meet:poll": report.poll, ...(op === "unread" ? {} : { "calendarOps:get": op }) });
  render(<ReportBody env="box" workspaceId="ws" lifeos={lifeos} report={report} />);
  return { convex, lifeos };
}
const best = (): HTMLElement[] => within(screen.getByRole("region", { name: "Best times" })).getAllByRole("listitem");
const cell = (i: number): HTMLElement => document.querySelector<HTMLElement>(`[data-cell="${i}"]`)!;
/** The cells ringed in `accent`: the time the grid speaks for. */
const ringedCells = (): number[] => [...document.querySelectorAll("[data-cell].outline-accent")].map((c) => Number(c.getAttribute("data-cell")));

describe("the best times", () => {
  it("stand in LifeOS's order, each its day and span, who it fits, and in amber a must-attend person it loses", () => {
    body();
    const rows = best();
    expect(rows).toHaveLength(5);
    expect(rows[0]!.textContent).toBe("Tue, Dec 1511:00 AM to 12:00 PMAll 4 answers freePick");
    expect(rows[1]!.textContent).toContain("3 of 4 answers free, Priya if needed");
    expect(rows[2]!.textContent).toContain("Jordan\u00a0(not\u00a0confirmed) can't");
    expect(rows[3]!.querySelector(".text-warning")!.textContent).toBe("Dana must attend and can't");
    expect(rows[2]!.querySelector(".text-warning")).toBeNull();
    // The first time's Pick is the page's one primary press; the others wait for the row's hover.
    const picks = screen.getAllByRole("button", { name: /^Pick / });
    expect(picks[0]!.getAttribute("data-variant")).toBe("default");
    expect(picks.slice(1).every((b) => b.getAttribute("data-variant") === "secondary")).toBe(true);
  });

  it("lights the time picked on the grid, the first at the start", () => {
    body();
    const ringed = () => [...document.querySelectorAll("[data-cell].outline-accent")].map((c) => Number(c.getAttribute("data-cell")));
    expect(ringed()).toEqual(RANKED[0]!.cells);
    fireEvent.click(within(best()[2]!).getByRole("button", { pressed: false }));
    expect(ringed()).toEqual(RANKED[2]!.cells);
  });

  it("offers what is left of a time already begun while the meeting still fits, and says so when every one has passed", () => {
    vi.setSystemTime(AT(1, 10, 15));
    body();
    // Tue 10:00 to 11:00 has begun, and its 10:30 start still fits: it is offered as 10:30 to 11:00.
    expect(best().map((r) => r.textContent!.slice(0, 22))).toEqual(["Tue, Dec 1511:00 AM to", "Tue, Dec 1510:30 to 11", "Thu, Dec 172:00 to 4:0", "Tue, Dec 1512:00 to 1:", "Fri, Dec 189:00 to 10:"]);
    cleanup();
    // At 10:35 nothing of it is left to start in.
    vi.setSystemTime(AT(1, 10, 35));
    body();
    expect(best().map((r) => r.textContent!.slice(0, 22))).toEqual(["Tue, Dec 1511:00 AM to", "Thu, Dec 172:00 to 4:0", "Tue, Dec 1512:00 to 1:", "Fri, Dec 189:00 to 10:"]);
    cleanup();
    vi.setSystemTime(AT(5, 9));
    body();
    expect(screen.getByText("Every time it offered has passed")).toBeTruthy();
  });

  it("keeps the time he chose as its first start passes and the row reads what is left of it", () => {
    body();
    // He chooses Tue 10:00 to 11:00 AM, the second best time.
    fireEvent.click(within(best()[1]!).getByRole("button", { pressed: false }));
    expect(ringedCells()).toEqual(RANKED[1]!.cells);
    // 10:15: the row reads 10:30 to 11:00, and is still the one chosen (a person pressed and let go redraws the report).
    act(() => void vi.setSystemTime(AT(1, 10, 15)));
    fireEvent.click(document.querySelector<HTMLElement>('[aria-label^="Sam Ortiz,"]')!);
    fireEvent.click(document.querySelector<HTMLElement>('[aria-label^="Sam Ortiz,"]')!);
    expect(best()[1]!.textContent).toContain("Tue, Dec 1510:30 to 11:00 AM");
    expect(within(best()[1]!).getByRole("button", { pressed: true })).toBeTruthy();
    expect(ringedCells()).toEqual([RANKED[1]!.cells[1]]);
  });

  it("keeps the time he chose when a new answer ranks the list again", () => {
    const { lifeos } = stand({ "meet:report": REPORT, "meet:poll": POLL });
    const { rerender } = render(<ReportBody env="box" workspaceId="ws" lifeos={lifeos} report={REPORT} />);
    const ringed = () => [...document.querySelectorAll("[data-cell].outline-accent")].map((c) => c.getAttribute("data-cell"));
    fireEvent.click(within(best()[2]!).getByRole("button", { pressed: false }));
    const chosen = ringed();
    // The same answers ranked again with Thursday first: the ring and the chosen row stay on Thursday.
    rerender(<ReportBody env="box" workspaceId="ws" lifeos={lifeos} report={{ ...REPORT, ranked: [RANKED[2]!, RANKED[0]!, RANKED[1]!, RANKED[3]!, RANKED[4]!] }} />);
    expect(ringed()).toEqual(chosen);
    expect(best()[0]!.querySelector('[aria-pressed="true"]')).not.toBeNull();
  });

  it.each([
    [15, "Central Time, 15 min slots"],
    [30, "Central Time, 30 min slots"],
    [60, "Central Time, 1 hour slots"],
  ] as const)("says a %i-minute grid's slots as the maker does: \"%s\"", (slot, words) => {
    body({ ...REPORT, poll: { ...POLL, slot } });
    expect(document.querySelector("[data-grid-heading]")!.nextElementSibling!.textContent).toBe(words);
  });

  it("leaves a pressed cell behind when the page turns, and stays on the page he turned to", () => {
    // Ten days, two rows a day: the best time is on the second page, Wed Dec 23.
    const dates = Array.from({ length: 10 }, (_, d) => `2026-12-${String(14 + d)}`);
    const cells = dates.flatMap((date, d) => [0, 1].map((r) => ({ i: d * 2 + r, start: AT(d, 9, r * 30), end: AT(d, 9, r * 30 + 30), date, minute: 540 + r * 30, label: r ? "9:30 AM" : "9:00 AM" })));
    const sam = { ...REPORT.answers[0]!, cells: `${"0".repeat(18)}11` };
    const run = { start: 18, cells: [18, 19], from: AT(9, 9), to: AT(9, 10), free: ["a_sam"], ifNeeded: [], cant: [], lostMust: [], mine: false };
    body({ ...REPORT, poll: { ...POLL, dates }, cells, busy: "0".repeat(20), answers: [sam], ranked: [run] });
    const range = () => document.querySelector("[data-heat-grid]")!.firstElementChild!.textContent;
    const sams = () => screen.getByRole("button", { name: /^Sam Ortiz,/ }).getAttribute("aria-label");
    expect(range()).toBe("Dec 21 to Dec 23");
    // A cell on that page pressed: Asked speaks for it.
    fireEvent.click(cell(16));
    expect(sams()).toBe("Sam Ortiz, Can't");
    expect(document.querySelector("[data-said]")!.textContent).toContain("No one free.");
    // Earlier days: the cell is left behind, and Asked and the line return to the best time; the page stays.
    fireEvent.click(screen.getByRole("button", { name: "Earlier days" }));
    expect(range()).toBe("Dec 14 to Dec 20");
    expect(document.querySelector("[data-said]")!.textContent).toBe("");
    expect(sams()).toBe("Sam Ortiz, Free");
  });

  it("says when nothing has been answered", () => {
    body({ ...REPORT, answers: [], ranked: [] });
    expect(screen.getByText("No answers yet")).toBeTruthy();
    // No ramp to key and no count to say: the legend keeps only the hatch, each cell says no one has answered.
    expect(document.querySelector("[data-heat-legend]")!.textContent).toBe("You are busy, in any job");
    expect(cell(ROWS + 4).getAttribute("aria-label")).toBe("Tue, Dec 15, 11:00 AM, no answers yet");
  });
});

describe("the grid", () => {
  it("hatches his own busy time over the answers, and names each cell's count to a reader", () => {
    body();
    expect(cell(0).getAttribute("data-busy")).toBe("");
    expect(cell(0).className).toContain("repeating-linear-gradient");
    expect(cell(0).getAttribute("aria-label")).toBe("Mon, Dec 14, 9:00 AM, 0 of 4 free, you are busy");
    expect(cell(ROWS + 4).getAttribute("data-busy")).toBeNull();
    expect(cell(ROWS + 4).getAttribute("aria-label")).toBe("Tue, Dec 15, 11:00 AM, 4 of 4 free");
    // A cell no one is free in is a ring, never a fill; more free is a darker step of the neutral series.
    expect(cell(5).className).toContain("ring-1");
    expect(cell(ROWS + 4).style.backgroundColor).toContain("color-mix");
  });

  it("has a legend that numbers the steps and names the hatch, the hatch only when a cell is hatched", () => {
    body();
    const legend = document.querySelector<HTMLElement>("[data-heat-legend]")!;
    expect(legend.textContent).toBe("0" + "4 free" + "You are busy, in any job");
    expect(legend.querySelectorAll("i")).toHaveLength(1 + 4 + 1);
    cleanup();
    body({ ...REPORT, busy: "0".repeat(REPORT.busy.length) });
    expect(document.querySelector("[data-heat-legend]")!.textContent).toBe("0" + "4 free");
    expect(document.querySelectorAll("[data-heat-legend] i")).toHaveLength(1 + 4);
  });

  it("names a pressed time's people under the grid, its line taking room in one column only once something is pressed", () => {
    body();
    const line = () => document.querySelector<HTMLElement>("[data-said]")!;
    expect(line().className).not.toMatch(/(^| )(mt-3|min-h-5)( |$)/);
    expect(line().className).toContain("@[760px]/report:min-h-5");
    fireEvent.click(cell(ROWS + 2));
    expect(document.querySelector("[data-said]")!.textContent).toBe("Tue, Dec 15, 10:00 AM: Sam, Dana and Jordan\u00a0(not\u00a0confirmed) free. Priya\u00a0if\u00a0needed.");
    expect(line().className).toMatch(/(^| )mt-3( |$)/);
    fireEvent.click(cell(0));
    expect(document.querySelector("[data-said]")!.textContent).toContain("No one free.");
    expect(document.querySelector("[data-said]")!.textContent).toContain("You are busy.");
  });

  it("has Asked speak for the ringed cell while one is, and for the best time again once it is cleared", () => {
    body();
    const state = (name: string): string => screen.getByRole("button", { name: new RegExp(`^${name},`) }).getAttribute("aria-label")!.split(", ").at(-1)!;
    const shown = (name: string): string => document.querySelector(`[data-person] [aria-label^="${name},"]`)!.parentElement!.textContent!;
    // The best time, Tue 11:00 AM to 12:00 PM: everyone who answered is free.
    expect(["Sam Ortiz", "Dana Lee", "Priya Raman"].map(state)).toEqual(["Free", "Free", "Free"]);
    // Tue 10:00 AM pressed: Priya is only free if needed then, on her row as in the line under the grid.
    fireEvent.click(cell(ROWS + 2));
    expect(state("Priya Raman")).toBe("If needed");
    expect(shown("Priya Raman")).toContain("If needed");
    expect(state("Sam Ortiz")).toBe("Free");
    // Mon 9:00 AM: no one.
    fireEvent.click(cell(0));
    expect(["Sam Ortiz", "Dana Lee", "Priya Raman"].map(state)).toEqual(["Can't", "Can't", "Can't"]);
    // The ring cleared: the best time speaks again.
    fireEvent.click(cell(0));
    expect(["Sam Ortiz", "Dana Lee", "Priya Raman"].map(state)).toEqual(["Free", "Free", "Free"]);
  });

  it("shows a pressed person's own answer, their gate's answers as text, and a legend of their own", () => {
    body();
    fireEvent.click(screen.getByRole("button", { name: /^Sam Ortiz,/ }));
    expect(cell(ROWS + 2).className).toContain("bg-primary");
    expect(cell(0).className).not.toContain("bg-primary");
    expect(cell(ROWS * 2).className).toContain("bg-primary/35");
    expect(document.querySelector("[data-heat-legend]")!.textContent).toBe("FreeIf neededNot freeYou are busy, in any job");
    // Whose answer the grid shows stands above it; their gate's answers under it.
    expect(document.querySelector("[data-grid-heading]")!.textContent).toBe("Sam Ortiz's answer");
    // The possessive belongs to the name: its "'s" in the name's colour.
    expect(document.querySelector("[data-grid-heading] .text-foreground")!.textContent).toBe("Sam Ortiz's");
    expect(document.querySelector("[data-grid-claim]")).toBeNull();
    expect(document.querySelector("[data-said]")!.textContent).toBe("Which side are you on? Staff");
  });

  it("puts an unconfirmed person's claim above the grid, and heads a days poll's grid by day", () => {
    body();
    fireEvent.click(screen.getByRole("button", { name: /^Jordan Wells, says they are/ }));
    expect(document.querySelector("[data-grid-heading]")!.textContent).toBe("Jordan Wells's answer");
    expect(document.querySelector("[data-grid-claim]")!.textContent).toBe("says they are jordan.wells@example.com");
    cleanup();
    body(DAYS_REPORT);
    expect(document.querySelector("[data-grid-heading]")!.textContent).toBe("Answers by day");
  });
});

describe("the people asked", () => {
  it("say where each stands at the time picked, and Nudge drafts one held mail to those who have not answered", async () => {
    body();
    const asked = within(screen.getByRole("region", { name: "Asked" }));
    expect(screen.getByText("3 of 6 answered")).toBeTruthy();
    expect(asked.getAllByRole("listitem").map((r) => r.textContent)).toEqual(["SSam OrtizFree", "DDana LeeFree", "PPriya RamanFree", "JJordan WellsNo answer yet", "TTom BeckNo answer yet", "MMaya ChenNo answer yet"]);
    fireEvent.click(await screen.findByRole("button", { name: "Nudge 3" }));
    expect(mail.drafts).toEqual([
      expect.objectContaining({ to: ["jordan.wells@example.com", "tom.beck@example.com", "maya.chen@example.com"], subject: "Reminder: Spring planning call", body: expect.stringContaining("https://meet.example.com/p/k3Vq8xTz2LmN4cRw") }),
    ]);
  });

  it("reads an unproven answer as \"says they are\", with Link, his one press", () => {
    const { convex } = body();
    const also = within(screen.getByRole("region", { name: "Also answered" }));
    expect(also.getByText("says they are jordan.wells@example.com")).toBeTruthy();
    fireEvent.click(also.getByRole("button", { name: "Link" }));
    expect(writesOf(convex, "meet:linkAnswer")).toEqual([{ answerId: "a_jordan" }]);
  });
});

describe("Pick", () => {
  const ticks = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-invite]")].map((row) => [row.textContent, row.querySelector('[role="checkbox"]')!.getAttribute("aria-checked") === "true"]));

  it("says what the press does from the people it invites: with none ticked, no invitation is promised", async () => {
    const { convex } = body();
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Sends the invitation and closes the poll")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Send invites" })).toBeTruthy();
    for (const box of within(dialog).getAllByRole("checkbox")) if (box.getAttribute("aria-checked") === "true" || (box as HTMLInputElement).checked) fireEvent.click(box);
    // The line and the button read the same count: no one to invite, so the meeting is his calendar's alone.
    expect(within(dialog).getByText("Adds the meeting to your calendar and closes the poll")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Add to calendar" })).toBeTruthy();
    expect(within(dialog).queryByText("Sends the invitation and closes the poll")).toBeNull();
    // The toast that follows reads the same count: none invited, so it says Adding and Added, never invites.
    picked.follows = [];
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to calendar" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    expect(picked.follows[0]![3]).toEqual(pickTold(false, 0, "Spring planning call"));
  });

  it("says each person's state and ticks them by default for the start chosen, keeping his own ticks", async () => {
    // Tue 11:30 AM to 12:30 PM: Dana, who must attend, is free at 11:30 alone.
    const run = { start: 5, cells: [ROWS + 5, ROWS + 6], from: AT(1, 11, 30), to: AT(1, 12, 30), free: ["a_sam", "a_priya", "a_jordan"], ifNeeded: [], cant: ["a_dana"], lostMust: ["a_dana"], mine: false };
    const { convex } = body({ ...REPORT, ranked: [run] });
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    const dana = () => dialog.querySelector('[data-invite="dana.lee@example.com"]')!.textContent;
    const tick = (name: string) => within(dialog).getByRole("checkbox", { name });
    const on = (name: string) => tick(name).getAttribute("aria-checked") === "true";
    const startAt = async (clock: string) => {
      await act(async () => fireEvent.click(within(dialog).getByRole("combobox", { name: "Starts" })));
      const option = await screen.findByRole("option", { name: clock });
      await act(async () => {
        fireEvent.pointerDown(option, { pointerType: "mouse" });
        fireEvent.click(option);
      });
    };
    // The first start, 11:30: free then, whatever 12:00 holds, and so ticked: the tick and the words read one time.
    expect(within(dialog).getByRole("heading", { name: /11:30\u00a0AM/ })).toBeTruthy();
    expect(dana()).toBe("Dana LeeFree");
    expect(on("Dana Lee")).toBe(true);
    // 12:00: she can't, and must attend; her default tick follows.
    await startAt("12:00 PM");
    expect(dana()).toBe("Dana LeeCan't, must attend");
    expect(on("Dana Lee")).toBe(false);
    // His own ticks stand whatever start he chooses: Sam off, Dana on.
    fireEvent.click(tick("Sam Ortiz"));
    fireEvent.click(tick("Dana Lee"));
    await startAt("11:30 AM");
    await startAt("12:00 PM");
    expect([on("Sam Ortiz"), on("Dana Lee"), on("Priya Raman")]).toEqual([false, true, true]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    // Those asked who have not answered are invited by default too; Sam, whom he unticked, is not.
    expect(writesOf(convex, "meet:pick")[0]!.attendees).toEqual(["dana.lee@example.com", "priya@example.com", "jordan.wells@example.com", "tom.beck@example.com", "maya.chen@example.com"]);
  });

  it("says in the dialog when LifeOS does not move the meeting, in a move's words", async () => {
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    convex.onWrite("meet:pick", () => {
      throw new Error("The calendar is not answering");
    });
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    expect(await within(dialog).findByText(/The calendar is not answering|LifeOS did not move the meeting/)).toBeTruthy();
    expect(within(dialog).queryByText(/did not make/)).toBeNull();
  });

  it("shows his whole note in the invitation, its line breaks and all", async () => {
    const note = "Bring your team's roster.\nParking is in Lot B, behind the arena.\nWe start on time.\nThe room is on the second floor.";
    body({ ...REPORT, poll: { ...POLL, note } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const shown = (await screen.findByRole("dialog")).querySelector<HTMLElement>("[data-invitation-note]")!;
    expect(shown.textContent).toBe(note);
    expect(shown.className).toContain("whitespace-pre-line");
    expect(shown.className).not.toContain("line-clamp");
  });

  it("words the line and the press from one count", () => {
    expect(pickWords(3)).toEqual({ line: "Sends the invitation and closes the poll", press: "Send invites" });
    expect(pickWords(0)).toEqual({ line: "Adds the meeting to your calendar and closes the poll", press: "Add to calendar" });
    // A move says where the meeting is now, and who the calendar tells: those invited, and those taken off it.
    const from = "Tue, Dec 15, 11:00 to 11:30 AM";
    expect(moveWords(from, 2, 0)).toEqual({ line: `From ${from}`, told: "The calendar's update tells everyone invited.", press: "Move the meeting" });
    expect(moveWords(from, 2, 1).told).toBe("The calendar's update tells everyone invited, and the guest you removed.");
    expect(moveWords(from, 0, 3).told).toBe("The calendar tells the 3 guests you removed.");
    expect(moveWords(from, 0, 0).told).toBe("No one is invited, so no one is told.");
    // A meeting the calendar has not made yet is changed where its write waits: no one hears of a move.
    expect(moveWords(from, 2, 1, { unwritten: true }).told).toBe("Not on the calendar yet. Invites will use this time.");
    expect(moveWords(from, 0, 3, { unwritten: true }).told).toBe("Not on the calendar yet. No one is invited.");
    // A move closes a poll that is open again, as a first pick does.
    expect(moveWords(from, 2, 0, { closes: true }).told).toBe("The calendar's update tells everyone invited. The poll closes again.");
    // A poll already closed is not closed again.
    expect(pickWords(3, false)).toEqual({ line: "Sends the invitation", press: "Send invites" });
    expect(pickWords(0, false)).toEqual({ line: "Adds the meeting to your calendar", press: "Add to calendar" });
  });

  it("promises no Teams link, which no Outlook carrier makes: a Teams meeting on an Outlook poll is made without one", async () => {
    const { convex } = body({ ...REPORT, poll: { ...POLL, place: { kind: "video", video: "teams" }, target: { account: "esports@example.com", route: "local" } } });
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("[data-invitation]")!.textContent).toContain("A Teams meeting, made without a link, on esports@example.com");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ video: "teams" }));
  });

  it("shows the invitation as it will go and ticks by the rule: free and if needed with a proven address, and those not yet answered", async () => {
    const { convex } = body();
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[1]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("heading")[0]!.textContent).toBe("Tue,\u00a0Dec\u00a015, 10:00\u00a0to\u00a010:30\u00a0AM");
    expect(ticks()).toEqual({ "Sam OrtizFree": true, "Dana LeeFree": true, "Priya RamanIf needed": true, "Jordan WellsNo answer yet": true, "Tom BeckNo answer yet": true, "Maya ChenNo answer yet": true, "Jordan Wellssays they are jordan.wells@example.com": false });
    expect(dialog.querySelector("[data-invitation]")!.textContent).toBe("Spring planning callHalf an hour to settle the venue and the bracket before winter break.A Google Meet link, made with the meeting, on esports@example.com");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Tom Beck" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toEqual({ id: "poll_spring", start: AT(1, 10), end: AT(1, 10, 30), attendees: ["sam.ortiz@example.com", "dana.lee@example.com", "priya@example.com", "jordan.wells@example.com", "maya.chen@example.com"], video: "meet" });
  });

  it("leaves out anyone who can't, a must-attend one said in amber, and asks the start in a longer run", async () => {
    body();
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[3]!);
    const dialog = await screen.findByRole("dialog");
    expect(ticks()["Dana LeeCan't, must attend"]).toBe(false);
    expect(dialog.querySelector(".text-warning")!.textContent).toBe("Can't, must attend");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[2]!);
    const longer = await screen.findByRole("dialog");
    expect(within(longer).getByRole("combobox", { name: "Starts" }).textContent).toBe("2:00 PM");
  });

  it("asks a days poll when it starts, with All day on a Google calendar, and keeps its length", async () => {
    const days: PollReport = { ...REPORT, poll: { ...POLL, mode: "days", dates: ["2026-12-15"], window: undefined, length: 60 }, cells: [{ i: 0, date: "2026-12-15" }], busy: "0", ranked: [{ ...RANKED[0]!, cells: [0], start: AT(1, 0) }], answers: REPORT.answers.map((a) => ({ ...a, cells: "1" })) };
    const { convex } = body(days);
    convex.onWrite("meet:pick", () => ({ opId: "op1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Starts") as HTMLInputElement).value).toBe("9:00 AM");
    expect(within(dialog).getAllByRole("heading")[0]!.textContent).toBe("Tue,\u00a0Dec\u00a015, 9:00\u00a0to\u00a010:00\u00a0AM");
    fireEvent.click(within(dialog).getByRole("switch", { name: "All day" }));
    expect(within(dialog).queryByLabelText("Starts")).toBeNull();
    expect(within(dialog).getAllByRole("heading")[0]!.textContent).toBe("Tue,\u00a0Dec\u00a015, all\u00a0day");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: instantIn("2026-12-15", 0, POLL.zone), end: instantIn("2026-12-16", 0, POLL.zone), allDay: true });
  });

  it("asks a weekly poll for its first date, on its weekday, and makes one meeting", async () => {
    const weekly: PollReport = { ...REPORT, poll: { ...POLL, mode: "weekly", dates: undefined, weekdays: [2] }, cells: [{ i: 0, weekday: 2, minute: 600 }], busy: "0", ranked: [{ ...RANKED[0]!, cells: [0], start: AT(1, 10) }], answers: REPORT.answers.map((a) => ({ ...a, cells: "1" })) };
    const { convex } = body(weekly);
    convex.onWrite("meet:pick", () => ({ opId: "op1" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Day" }).textContent).toBe("Tue, Dec 15");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: instantIn("2026-12-15", 600, POLL.zone), end: instantIn("2026-12-15", 630, POLL.zone) });
  });

  it("refuses a time that has passed while the dialog was open", async () => {
    body();
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    act(() => void vi.setSystemTime(AT(1, 11, 5)));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Tom Beck" }));
    expect(within(dialog).getByText("That time has passed. Pick a later one.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send invites" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says Pick moves the meeting on a poll reopened after its meeting was made", async () => {
    body({ ...REPORT, poll: { ...POLL, state: "open", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    expect(screen.queryAllByRole("button", { name: /^Pick / })).toEqual([]);
    fireEvent.click(screen.getAllByRole("button", { name: /^Move the meeting to / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From Tue, Dec 15, 11:00 to 11:30 AM")).toBeTruthy();
    // The poll is open again, and a move closes it as a first pick does: the dialog says so before the press.
    expect(dialog.querySelector("[data-pick-told]")!.textContent).toBe("The calendar's update tells everyone invited. The poll closes again.");
    expect(within(dialog).getByRole("button", { name: "Move the meeting" })).toBeTruthy();
    // A move changes the time and the guests alone: it shows no invitation it does not send.
    expect(dialog.querySelector("[data-invitation]")).toBeNull();
    // Reopened, the poll's own fact still stands above Best times in a narrow report: only "Set for …" is left to the Set row.
    expect(document.querySelector("[data-report-fact]")!.textContent).toMatch(/^Closes /);
  });

  it("says a meeting still waiting on the calendar, and that a move of it tells no one of a move", async () => {
    // The first write still waits: LifeOS changes it where it waits, so the invitation goes out once, at the new time.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com", "dana.lee@example.com"] } } });
    convex.answer("calendarOps:get", { kind: "create", status: "queued" });
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("Waiting for the calendar"));
    expect(best()[0]!.querySelector("[data-best-note]")!.className).toContain("text-muted-foreground");
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    const told = () => dialog.querySelector("[data-pick-told]")!.textContent;
    expect(told()).toBe("Not on the calendar yet. Invites will use this time.");
    for (const box of within(dialog).getAllByRole("checkbox")) if (box.getAttribute("aria-checked") === "true") fireEvent.click(box);
    // No guest was ever told of it, so clearing every tick tells no one they are off it.
    expect(told()).toBe("Not on the calendar yet. No one is invited.");
    picked.follows = [];
    // The press is a first pick's, as the toast will be: no one is invited now, so it adds to his calendar.
    expect(within(dialog).queryByRole("button", { name: "Move the meeting" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to calendar" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    // The toast follows the write that will complete, a first one: Adding, never Moved.
    expect(picked.follows[0]![3]).toEqual(pickTold(false, 0, "Spring planning call"));
  });

  it("keeps a move a move while it waits on the calendar, and says a refused one did not move the meeting", async () => {
    // The meeting is written and its guests hold it; the last change is a move, still to be sent.
    const set = { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op2", attendees: ["sam.ortiz@example.com", "dana.lee@example.com"] } } };
    const { convex } = body(set);
    convex.answer("calendarOps:get", { kind: "update", status: "queued" });
    convex.onWrite("meet:pick", () => ({ opId: "op2", eventId: "ev1" }));
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("The move is waiting for the calendar"));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("[data-pick-told]")!.textContent).toBe("The calendar's update tells everyone invited.");
    picked.follows = [];
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    expect(picked.follows[0]![3]).toEqual(pickTold(true, 2, "Spring planning call"));
    cleanup();
    // Refused, the meeting is still on the calendar at its earlier time: the row never says it is off it.
    const refused = body(set);
    refused.convex.answer("calendarOps:get", { kind: "update", status: "failed", error: "The calendar needs a new sign-in." });
    refused.convex.onWrite("meet:pick", () => ({ opId: "op2", eventId: "ev1" }));
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("The calendar did not move it: The calendar needs a new sign-in."));
    // The saved time never reached the calendar, so choosing it again sends the move once more.
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const again = await screen.findByRole("dialog");
    await act(async () => fireEvent.click(within(again).getByRole("combobox", { name: "Starts" })));
    const eleven = await screen.findByRole("option", { name: "11:00 AM" });
    await act(async () => {
      fireEvent.pointerDown(eleven, { pointerType: "mouse" });
      fireEvent.click(eleven);
    });
    expect((within(again).getByRole("button", { name: "Move the meeting" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says a meeting the calendar refused is on no calendar, with its reason", async () => {
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    convex.answer("calendarOps:get", { kind: "create", status: "failed", error: "The calendar needs a new sign-in." });
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("Not on the calendar: The calendar needs a new sign-in."));
    expect(best()[0]!.querySelector("[data-best-note]")!.className).toContain("text-destructive");
    cleanup();
    // Written, the row says nothing of the calendar.
    const done = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    done.convex.answer("calendarOps:get", { status: "done" });
    expect(best()[0]!.querySelector("[data-best-note]")).toBeNull();
  });

  it("gives a refused write a Retry beside its reason while its time is ahead, even with no other time to move to", async () => {
    // One start left, and it is the meeting's own: no row offers a Move, so Retry is the one way forward.
    const run = { start: 4, cells: [ROWS + 4], from: AT(1, 11), to: AT(1, 11, 30), free: ["a_sam", "a_dana", "a_priya", "a_jordan"], ifNeeded: [], cant: [], lostMust: [], mine: false };
    const set = { ...REPORT, ranked: [run], poll: { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com", "dana.lee@example.com"] } } };
    const { convex } = body(set);
    convex.answer("calendarOps:get", { kind: "create", status: "failed", error: "The calendar needs a new sign-in." });
    convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("Not on the calendar: The calendar needs a new sign-in."));
    expect(best()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Move the meeting to / })).toBeNull();
    picked.follows = [];
    fireEvent.click(within(best()[0]!).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    // The same time and the same guests, sent again.
    expect(writesOf(convex, "meet:pick")[0]).toEqual({ id: "poll_spring", start: AT(1, 11), end: AT(1, 11, 30), attendees: ["sam.ortiz@example.com", "dana.lee@example.com"], video: "meet" });
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    // A first write sent again is told as a first pick is.
    expect(picked.follows[0]![3]).toEqual(pickTold(false, 2, "Spring planning call"));
    cleanup();
    // A refused move is retried as a move.
    const moved = body(set);
    moved.convex.answer("calendarOps:get", { kind: "update", status: "failed", error: "The calendar needs a new sign-in." });
    moved.convex.onWrite("meet:pick", () => ({ opId: "op1", eventId: "ev1" }));
    picked.follows = [];
    fireEvent.click(await within(best()[0]!).findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    expect(picked.follows[0]![3]).toEqual(pickTold(true, 2, "Spring planning call"));
    cleanup();
    // Its time gone by, there is nothing to send again; written, nothing to retry.
    vi.setSystemTime(AT(1, 11, 5));
    const late = body(set);
    late.convex.answer("calendarOps:get", { kind: "create", status: "failed", error: "The calendar needs a new sign-in." });
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();
    vi.setSystemTime(AT(0, 10));
    const done = body(set);
    done.convex.answer("calendarOps:get", { kind: "create", status: "done" });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("promises nothing of who hears before LifeOS says where the meeting's calendar change stands", async () => {
    // The change's row is not read yet: the dialog says where the meeting is, and waits to say who is told.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com"] } } }, "unread");
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From Tue, Dec 15, 11:00 to 11:30 AM")).toBeTruthy();
    expect(dialog.querySelector("[data-pick-told]")).toBeNull();
    // Read: written, so a move is an update, and the line says who it tells.
    act(() => void convex.answer("calendarOps:get", { kind: "create", status: "done" }));
    await waitFor(() => expect(dialog.querySelector("[data-pick-told]")!.textContent).toBe("The calendar's update tells everyone invited."));
  });

  it("turns Move off while the calendar is writing the meeting, and says so", async () => {
    // LifeOS refuses a pick while the write is on its way: the press is off before he tries.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com"] } } });
    convex.answer("calendarOps:get", { kind: "create", status: "sending" });
    await waitFor(() => expect(best()[0]!.querySelector("[data-best-note]")!.textContent).toBe("The calendar is writing it now"));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("[data-pick-told]")!.textContent).toBe("The calendar is writing it now. Move it in a minute.");
    expect((within(dialog).getByRole("button", { name: "Move the meeting" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(dialog.querySelector("form")!);
    expect(writesOf(convex, "meet:pick")).toEqual([]);
  });

  it("gives the toast the words of the write LifeOS queued, a first one or a move", async () => {
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com"] } } });
    convex.answer("calendarOps:get", { kind: "create", status: "done" });
    convex.onWrite("meet:pick", () => ({ opId: "op2", eventId: "ev1" }));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    picked.follows = [];
    fireEvent.click(await within(dialog).findByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    const wordsFor = picked.follows[0]![5] as (kind: string | undefined) => unknown;
    expect(wordsFor("update")).toEqual(pickTold(true, 1, "Spring planning call"));
    expect(wordsFor("create")).toEqual(pickTold(false, 1, "Spring planning call"));
  });

  it("shows a meeting gone while its poll is open again as gone, with Pick and the poll's own fact", () => {
    body({ ...REPORT, poll: { ...POLL, state: "open", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", goneAt: AT(0, 9) } } });
    expect(document.querySelector("[data-report-gone]")!.textContent).toBe("The meeting is no longer on the calendar. Pick a time to make it again.");
    expect(document.querySelector("[data-best-set]")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Pick / }).length).toBeGreaterThan(0);
    expect(document.querySelector("[data-report-fact]")!.textContent).toMatch(/^Closes /);
  });

  it("offers Pick again once the meeting has left the calendar, the old start included", async () => {
    // LifeOS closed the poll and kept the pick, noted gone: nothing is set, and the next pick makes a new meeting.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "closed", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com"], goneAt: AT(0, 9) } } });
    convex.onWrite("meet:pick", () => ({ opId: "op2", eventId: "ev2" }));
    expect(document.querySelector("[data-report-gone]")!.textContent).toBe("The meeting is no longer on the calendar. Pick a time to make it again.");
    expect(document.querySelector("[data-best-set]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Move the meeting to / })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    // The first best time, 11:00 AM to 12:00 PM, opens on 11:00: the old start is a start like any other.
    expect(within(dialog).getAllByRole("heading")[0]!.textContent).toBe("Tue,\u00a0Dec\u00a015, 11:00\u00a0to\u00a011:30\u00a0AM");
    expect(within(dialog).getByText("Sends the invitation")).toBeTruthy();
    expect(dialog.querySelector("[data-pick-told]")).toBeNull();
    expect(dialog.querySelector("[data-invitation]")).not.toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invites" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: AT(1, 11), end: AT(1, 11, 30) });
  });

  it("finds the set time on a weekly poll by its weekday and its minute, and says its own date", () => {
    // Thu Dec 17, 4:00 to 4:30 PM Central: inside the second best time, Thursdays 4:00 to 5:00 PM.
    body({ ...WEEKLY_REPORT, poll: { ...WEEKLY_REPORT.poll, state: "picked", picked: { start: AT(3, 16), end: AT(3, 16, 30) } } });
    const rows = best();
    expect(rows[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(rows[0]!.textContent).toContain("Thu, Dec 174:00 to 4:30 PM");
    expect(rows.slice(1).map((r) => r.querySelector("[data-best-set]"))).toEqual([null, null]);
    expect(ringedCells()).toEqual([6]);
  });

  it("says which time is set, its own span, and that every other one moves the meeting; nudges no one on a poll no longer open", async () => {
    // Set for 11:00 to 11:30 AM, inside the best time 11:00 AM to 12:00 PM: the meeting's own row says Set, and the
    // best time around it is another time to move to.
    body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    const rows = best();
    expect(rows[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(rows[0]!.textContent).toContain("Tue, Dec 1511:00 to 11:30 AM");
    expect(rows[0]!.querySelector("button[aria-label^='Move']")).toBeNull();
    expect(within(rows[1]!).getByRole("button", { name: /^Move the meeting to / }).textContent).toBe("Move…");
    expect(rows[1]!.textContent).toContain("11:00 AM to 12:00 PM");
    // The ring is the meeting's one cell, not the best time's two.
    expect(ringedCells()).toEqual([ROWS + 4]);
    expect(screen.queryByRole("button", { name: /^Nudge/ })).toBeNull();
    // The Set row says when it is set: the fact the narrow header drops is not said again above Best times.
    expect(document.querySelector("[data-report-fact]")).toBeNull();
    fireEvent.click(within(rows[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From Tue, Dec 15, 11:00 to 11:30 AM")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Move the meeting" })).toBeTruthy();
  });

  it("rings the set time by default, not the best, so Asked speaks for the meeting that is set", () => {
    // The meeting is set for Tue 10:00 AM: Priya is only free if needed then.
    body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 10), end: AT(1, 10, 30) } } });
    const rows = best();
    expect(rows[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(rows[0]!.querySelector('[aria-pressed="true"]')).not.toBeNull();
    expect(rows.slice(1).every((r) => !r.querySelector('[aria-pressed="true"]'))).toBe(true);
    expect(screen.getByRole("button", { name: /^Priya Raman,/ }).getAttribute("aria-label")).toBe("Priya Raman, If needed");
  });

  it("reads the set meeting's own start and end, not the best time around it: Dana free at 11:30, though not at noon", () => {
    // The best time is 11:30 AM to 12:30 PM, when Dana, who must attend, can't; the meeting is set for 11:30 to 12:00.
    const run = { start: 5, cells: [ROWS + 5, ROWS + 6], from: AT(1, 11, 30), to: AT(1, 12, 30), free: ["a_sam", "a_priya", "a_jordan"], ifNeeded: [], cant: ["a_dana"], lostMust: ["a_dana"], mine: false };
    body({ ...REPORT, ranked: [run], poll: { ...POLL, state: "picked", picked: { start: AT(1, 11, 30), end: AT(1, 12) } } });
    const rows = best();
    expect(rows.map((r) => r.querySelector("[data-best-set]")?.textContent ?? null)).toEqual(["Set", null]);
    expect(rows[0]!.textContent).toContain("11:30 AM to 12:00 PM");
    expect(rows[0]!.textContent).not.toContain("must attend and can't");
    expect(ringedCells()).toEqual([ROWS + 5]);
    expect(screen.getByRole("button", { name: /^Dana Lee,/ }).getAttribute("aria-label")).toBe("Dana Lee, Free");
  });

  it("keeps the set meeting's row when it is no longer one of the best times", () => {
    // Set for Mon 9:00 AM, which no best time holds: it still leads the list, and Asked speaks for it.
    body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(0, 9), end: AT(0, 9, 30) } } });
    const rows = best();
    expect(rows[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(rows[0]!.textContent).toContain("Mon, Dec 149:00 to 9:30 AM");
    expect(rows).toHaveLength(1 + RANKED.length);
    expect(ringedCells()).toEqual([0]);
    expect(["Sam Ortiz", "Dana Lee", "Priya Raman"].map((n) => screen.getByRole("button", { name: new RegExp(`^${n},`) }).getAttribute("aria-label")!.split(", ").at(-1))).toEqual(["Can't", "Can't", "Can't"]);
  });

  it("keeps who the meeting already invites when it moves, whoever the new time suits", async () => {
    // Set for Tue 11:00 AM with Dana and Priya invited; moved to the second best time, 10:00 AM, Sam is free and Dana too.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), attendees: ["Dana.Lee@example.com", "priya@example.com"] } } });
    convex.onWrite("meet:pick", () => ({ opId: "op3", eventId: "ev1" }));
    fireEvent.click(within(best()[2]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    const on = (name: string) => within(dialog).getByRole("checkbox", { name }).getAttribute("aria-checked") === "true";
    expect(["Sam Ortiz", "Dana Lee", "Priya Raman", "Tom Beck"].map(on)).toEqual([false, true, true, false]);
    // The state beside each name still says how the new time suits them.
    expect(dialog.querySelector('[data-invite="sam.ortiz@example.com"]')!.textContent).toBe("Sam OrtizFree");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]!.attendees).toEqual(["dana.lee@example.com", "priya@example.com"]);
  });

  it("says nothing it cannot do on a poll with no calendar, and no closing of a poll already closed", async () => {
    body({ ...REPORT, poll: { ...POLL, target: null } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Sends the invitation|Adds the meeting/)).toBeNull();
    expect(within(dialog).getByText("This poll has no calendar to write to. Give it one in Edit.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send invites" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    body({ ...REPORT, poll: { ...POLL, state: "closed" } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    expect(within(await screen.findByRole("dialog")).getByText("Sends the invitation")).toBeTruthy();
  });

  it("opens a Move on the first time that is not the meeting's own, and keeps the press off on the meeting's own time", async () => {
    // Set for 11:00 to 11:30 AM; the best time around it, 11:00 AM to 12:00 PM, offers 11:00 and 11:30.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    convex.onWrite("meet:pick", () => ({ opId: "op4", eventId: "ev1" }));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    const press = () => within(dialog).getByRole("button", { name: "Move the meeting" }) as HTMLButtonElement;
    expect(within(dialog).getByRole("heading", { name: "Tue,\u00a0Dec\u00a015, 11:30\u00a0AM\u00a0to\u00a012:00\u00a0PM" })).toBeTruthy();
    expect(press().disabled).toBe(false);
    // Back to 11:00, the meeting's own time: nothing would move, so the press is off and says why.
    await act(async () => fireEvent.click(within(dialog).getByRole("combobox", { name: "Starts" })));
    const eleven = await screen.findByRole("option", { name: "11:00 AM" });
    await act(async () => {
      fireEvent.pointerDown(eleven, { pointerType: "mouse" });
      fireEvent.click(eleven);
    });
    expect(press().disabled).toBe(true);
    // The reason stands where who is told stood, once, and is no fault of his: muted, never the error's red.
    const told = dialog.querySelector("[data-pick-told]")!;
    expect(told.textContent).toBe("The meeting is already at this time.");
    expect(told.className).toContain("text-muted-foreground");
    expect(dialog.querySelector(".text-destructive")).toBeNull();
    fireEvent.submit(dialog.querySelector("form")!);
    expect(writesOf(convex, "meet:pick")).toEqual([]);
  });

  it("draws no Move for a best time that offers only the meeting's own time", () => {
    // Set for 11:00 to 11:30 AM, and the only best time is that half hour: nothing to move to.
    const run = { start: 4, cells: [ROWS + 4], from: AT(1, 11), to: AT(1, 11, 30), free: ["a_sam", "a_dana", "a_priya", "a_jordan"], ifNeeded: [], cant: [], lostMust: [], mine: false };
    body({ ...REPORT, ranked: [run], poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    expect(best()).toHaveLength(1);
    expect(best()[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(screen.queryByRole("button", { name: /^Move the meeting to / })).toBeNull();
  });

  it("keeps a whole-days best time on the meeting's own day, and moves to another hour of it", async () => {
    // Set for Wed, Dec 16, 9:00 to 11:00 AM: Wednesday is still a best time, for another hour or the whole day.
    const { convex } = body({ ...DAYS_REPORT, poll: { ...DAYS_REPORT.poll, state: "picked", picked: { start: AT(2, 9), end: AT(2, 11) } } });
    convex.onWrite("meet:pick", () => ({ opId: "op5", eventId: "ev1" }));
    const rows = best();
    expect(rows[0]!.querySelector("[data-best-set]")!.textContent).toBe("Set");
    expect(rows[0]!.textContent).toContain("Wed, Dec 169:00 to 11:00 AM");
    expect(rows[1]!.textContent).toContain("Wed, Dec 16All day");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    // It opens an hour on from the meeting's own start, so the press moves something.
    expect(within(dialog).getByRole("heading", { name: "Wed,\u00a0Dec\u00a016, 10:00\u00a0AM\u00a0to\u00a012:00\u00a0PM" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: AT(2, 10), end: AT(2, 12) });
  });

  it("keeps a weekly best time the meeting fills, and moves to the same time another week", async () => {
    // An hour's meeting set for Tue, Dec 15, 3:30 to 4:30 PM fills the Tuesday best time; its Day offers Dec 22.
    const weekly = { ...WEEKLY_REPORT, poll: { ...WEEKLY_REPORT.poll, length: 60, state: "picked" as const, picked: { start: AT(1, 15, 30), end: AT(1, 16, 30) } } };
    const { convex } = body(weekly);
    convex.onWrite("meet:pick", () => ({ opId: "op6", eventId: "ev1" }));
    const rows = best();
    expect(rows[0]!.textContent).toContain("Tue, Dec 153:30 to 4:30 PM");
    expect(rows[1]!.textContent).toContain("Tuesdays3:30 to 4:30 PM");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Tue,\u00a0Dec\u00a022, 3:30\u00a0to\u00a04:30\u00a0PM" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: AT(8, 15, 30), end: AT(8, 16, 30) });
  });

  it("follows a move with no one invited in a move's words, never Adding", async () => {
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } } });
    convex.onWrite("meet:pick", () => ({ opId: "op2", eventId: "ev1" }));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    for (const box of within(dialog).getAllByRole("checkbox")) if (box.getAttribute("aria-checked") === "true") fireEvent.click(box);
    expect(dialog.querySelector("[data-pick-told]")!.textContent).toBe("No one is invited, so no one is told.");
    picked.follows = [];
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    // A real move: to 11:30, never onto the meeting's own 11:00.
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: AT(1, 11, 30), end: AT(1, 12) });
    expect(picked.follows[0]![3]).toEqual(pickTold(true, 0, "Spring planning call"));
    expect((picked.follows[0]![3] as { waiting: string; done: string }).waiting).toBe("Moving Spring planning call");
  });

  it("says a move that clears every tick still tells the people it takes off the meeting", async () => {
    // The meeting invites three; with every tick cleared the calendar tells each they are off it.
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1", attendees: ["sam.ortiz@example.com", "dana.lee@example.com", "priya@example.com"] } } });
    convex.onWrite("meet:pick", () => ({ opId: "op7", eventId: "ev1" }));
    fireEvent.click(within(best()[1]!).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    const told = () => dialog.querySelector("[data-pick-told]")!.textContent;
    expect(told()).toBe("The calendar's update tells everyone invited.");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Priya Raman" }));
    expect(told()).toBe("The calendar's update tells everyone invited, and the guest you removed.");
    for (const box of within(dialog).getAllByRole("checkbox")) if (box.getAttribute("aria-checked") === "true") fireEvent.click(box);
    expect(told()).toBe("The calendar tells the 3 guests you removed.");
    picked.follows = [];
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(picked.follows).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ attendees: [] });
    expect((picked.follows[0]![3] as { done: string }).done).toBe("Moved Spring planning call. The 3 guests you removed are told.");
  });

  it("keeps a best time whose first start has passed while a later one still fits, and moves to it", async () => {
    // 11:05 on Tuesday, the meeting set for Thursday: Tue 11:00 AM to 12:00 PM still offers its 11:30 start.
    vi.setSystemTime(AT(1, 11, 5));
    const { convex } = body({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(3, 14), end: AT(3, 14, 30) } } });
    convex.onWrite("meet:pick", () => ({ opId: "op8", eventId: "ev1" }));
    const row = best().find((r) => r.textContent!.startsWith("Tue, Dec 1511:30 AM to 12:00 PM"))!;
    fireEvent.click(within(row).getByRole("button", { name: /^Move the meeting to / }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("heading")[0]!.textContent).toBe("Tue,\u00a0Dec\u00a015, 11:30\u00a0AM\u00a0to\u00a012:00\u00a0PM");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move the meeting" }));
    await waitFor(() => expect(writesOf(convex, "meet:pick")).toHaveLength(1));
    expect(writesOf(convex, "meet:pick")[0]).toMatchObject({ start: AT(1, 11, 30), end: AT(1, 12) });
  });

  it("offers a weekly poll's day while a later start of it is still ahead, with only the starts left", async () => {
    // 3:45 PM on Tuesday: Tuesdays 3:30 to 4:30 PM still has its 4:00 start today.
    vi.setSystemTime(AT(1, 15, 45));
    const { convex } = body(WEEKLY_REPORT);
    convex.onWrite("meet:pick", () => ({ opId: "op9" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Pick / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Day" }).textContent).toBe("Tue, Dec 15");
    expect(within(dialog).getByRole("combobox", { name: "Starts" }).textContent).toBe("4:00 PM");
    await act(async () => fireEvent.click(within(dialog).getByRole("combobox", { name: "Starts" })));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["4:00 PM"]);
  });
});

describe("the report's header", () => {
  it("says where the poll stands in one fact", () => {
    expect(standWords(POLL, AT(0, 10))).toBe("Closes Fri");
    expect(standWords({ ...POLL, state: "closed" }, AT(0, 10))).toBe("Closed");
    expect(standWords({ ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 12) } }, AT(0, 10))).toBe("Set for Tue, Dec 15, 11:00 AM");
    // A days poll's whole day is said as the list says it, by its mark or by its length.
    expect(standWords({ ...POLL, mode: "days", state: "picked", picked: { start: AT(1, 0), end: AT(2, 0) } }, AT(0, 10))).toBe("Set for Tue, Dec 15, all day");
    expect(standWords({ ...POLL, mode: "days", state: "picked", picked: { start: AT(1, 0), end: AT(2, 0), allDay: true } }, AT(0, 10))).toBe("Set for Tue, Dec 15, all day");
    expect(standWords({ ...POLL, mode: "days", state: "picked", picked: { start: AT(1, 9), end: AT(1, 11) } }, AT(0, 10))).toBe("Set for Tue, Dec 15, 9:00 AM");
  });

  it("leaves when it is set to the Set row, and says it only where the report draws none", () => {
    const set = { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 11, 30), opId: "op1" } };
    const { lifeos } = stand({ "meet:report": { ...REPORT, poll: set }, "meet:poll": set });
    render(<ReportHead {...viewProps(lifeos)} id="poll_spring" />);
    expect(screen.queryByText(/^Set for /)).toBeNull();
    cleanup();
    // A meeting outside the poll's grid has no row of its own: the header says when it is set.
    const far = { ...set, picked: { start: AT(9, 11), end: AT(9, 11, 30) } };
    const other = stand({ "meet:report": { ...REPORT, poll: far }, "meet:poll": far });
    render(<ReportHead {...viewProps(other.lifeos)} id="poll_spring" />);
    expect(screen.getByText("Set for Wed, Dec 23, 11:00 AM")).toBeTruthy();
  });

  it("copies the report as a table, and closes and reopens the poll", async () => {
    const write = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText: write } });
    const { convex, lifeos } = stand({ "meet:report": REPORT, "meet:poll": POLL });
    const { rerender } = render(<ReportHead {...viewProps(lifeos)} id="poll_spring" />);
    const more = () => screen.getByRole("button", { name: "More" });
    fireEvent.click(more());
    expect((await screen.findAllByRole("menuitem")).map((r) => r.textContent)).toEqual(["Edit…", "Copy as a table", "Export CSV", "Close the poll", "Duplicate", "Delete…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy as a table" }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect((write.mock.calls[0] as unknown as [string])[0].split("\n")[0]).toBe("Time\tSam Ortiz\tDana Lee\tPriya Raman\tJordan Wells\tFree");
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close the poll" }));
    expect(writesOf(convex, "meet:closePoll")).toEqual([{ id: "poll_spring" }]);
    act(() => void convex.answer("meet:poll", { ...POLL, state: "closed" }));
    rerender(<ReportHead {...viewProps(lifeos)} id="poll_spring" />);
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Reopen" }));
    // Its close day had not passed: it reopens to that day.
    expect(writesOf(convex, "meet:reopenPoll")).toEqual([{ id: "poll_spring" }]);
  });
});
