// Made-up polls, people and answers for meeting pickers' tests and previews: example.com people, no real one.
// Used by nothing in the app.
import type { AnswerRow, Cell, InviteeState, MeetList, PageRow, PollDoc, PollReport, PollRow, Ranked } from "@shared/work/meet";

export const ZONE = "America/Chicago";
/** Mon Dec 14 2026, midnight Central: the poll's first day. */
export const DAY0 = Date.UTC(2026, 11, 14, 6);
const HOUR = 3_600_000;
export const AT = (day: number, hour: number, minute = 0): number => DAY0 + day * 24 * HOUR + hour * HOUR + minute * 60_000;

export const PEOPLE = [
  { _id: "p_sam", name: "Sam Ortiz", emails: ["sam.ortiz@example.com"], lastAt: AT(-2, 10) },
  { _id: "p_dana", name: "Dana Lee", emails: ["dana.lee@example.com"] },
  { _id: "p_priya", name: "Priya Raman", emails: ["priya@example.com"] },
  { _id: "p_jordan", name: "Jordan Wells", emails: ["jordan.wells@example.com"] },
  { _id: "p_tom", name: "Tom Beck", emails: ["tom.beck@example.com"] },
  { _id: "p_maya", name: "Maya Chen", emails: ["maya.chen@example.com"] },
];

export const pollRow = (over: Partial<PollRow> = {}): PollRow => ({ _id: "poll_spring", title: "Spring planning call", state: "open", mode: "times", closesAt: AT(4, 18), asked: 6, answered: 4, answers: 4, publicId: "k3Vq8xTz2LmN4cRw", updatedAt: AT(-6, 10), needsHim: false, ...over });
export const pageRow = (over: Partial<PageRow> = {}): PageRow => ({ _id: "page_intro", title: "Intro call", slug: "intro-call", state: "live", requests: 0, upcoming: 4, bookedThisWeek: 3, pending: 0, updatedAt: AT(-1, 9, 12), needsHim: false, ...over });

export const FULL_LIST: MeetList = {
  polls: [
    pollRow({ _id: "poll_captains", title: "Captains check-in", asked: 4, answered: 4, answers: 4, needsHim: true, updatedAt: AT(-1, 8) }),
    pollRow(),
    pollRow({ _id: "poll_draft", title: "Venue walk-through", state: "draft", asked: 0, answered: 0, answers: 0, publicId: undefined, closesAt: undefined, updatedAt: AT(-3, 16) }),
    pollRow({ _id: "poll_budget", title: "Budget review", state: "picked", picked: { start: AT(-6, 14), end: AT(-6, 14, 30) }, updatedAt: AT(-14, 11) }),
  ],
  pages: [pageRow({ _id: "page_coaching", title: "Coaching consult", requests: 1, needsHim: true }), pageRow(), pageRow({ _id: "page_hours", title: "Office hours", state: "paused", upcoming: 0, bookedThisWeek: 0 })],
};

export const INVITEES = [
  { personId: "p_sam", name: "Sam Ortiz", email: "sam.ortiz@example.com", must: true },
  { personId: "p_dana", name: "Dana Lee", email: "dana.lee@example.com", must: true },
  { personId: "p_priya", name: "Priya Raman", email: "priya@example.com", must: false },
  { personId: "p_jordan", name: "Jordan Wells", email: "jordan.wells@example.com", must: false },
  { personId: "p_tom", name: "Tom Beck", email: "tom.beck@example.com", must: false },
  { personId: "p_maya", name: "Maya Chen", email: "maya.chen@example.com", must: false },
];

export const POLL: PollDoc = {
  _id: "poll_spring",
  sector: "purdue",
  state: "open",
  title: "Spring planning call",
  note: "Half an hour to settle the venue and the bracket before winter break.",
  mode: "times",
  dates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"],
  window: { from: 540, to: 1020 },
  slot: 30,
  length: 30,
  zone: ZONE,
  place: { kind: "video", video: "meet" },
  gate: { email: "required", domains: ["example.com"], questions: [{ id: "qside", label: "Which side are you on?", type: "choice", required: true, options: ["Players", "Staff"] }] },
  confirmEmail: true,
  onlyFree: false,
  showNames: true,
  anyone: false,
  invitees: INVITEES,
  target: { account: "esports@example.com", calendarId: "primary", route: "google" },
  closesAt: AT(4, 23, 59),
  keepDays: 30,
  publicId: "k3Vq8xTz2LmN4cRw",
  rev: 3,
  createdAt: AT(-7, 10),
  updatedAt: AT(-6, 10),
};

export const DRAFT: PollDoc = { ...POLL, _id: "poll_draft", state: "draft", title: "Venue walk-through", publicId: undefined, rev: 1, anyone: true, invitees: [] };

/** The calendars the job writes to, as `meet:targets` lists them: its Google calendar, the main one. */
export const TARGETS = { targets: [{ account: "esports@example.com", calendarId: "primary", route: "google" as const, label: "Esports calendar", main: true as const, video: ["meet" as const] }] };

// ── a report: five days of 9 to 5, sixteen half hours a day ─────────────

export const ROWS = 16;
const DATES = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
/** A clock's words as LifeOS labels a cell ("9:00 AM"). */
const clock = (minute: number): string => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${minute >= 720 ? "PM" : "AM"}`;
/** As LifeOS's `cellsOf` makes them: a start, an end, the date, the minute of his day and its label, on every cell. */
export const CELLS: Cell[] = Array.from({ length: 5 * ROWS }, (_, i) => {
  const day = Math.floor(i / ROWS);
  const row = i % ROWS;
  const start = AT(day, 9) + row * 30 * 60_000;
  const minute = 540 + row * 30;
  return { i, start, end: start + 30 * 60_000, date: DATES[day], minute, label: clock(minute) };
});
const cellOf = (day: number, row: number): number => day * ROWS + row;

/** Each answer's cells: free across the morning of Tue, Wed and the Thursday afternoon, with a spread of the rest. */
function paint(free: (day: number, row: number) => "0" | "1" | "2"): string {
  return CELLS.map((c) => free(Math.floor(c.i / ROWS), c.i % ROWS)).join("");
}
export const ANSWERS: AnswerRow[] = [
  { _id: "a_sam", name: "Sam Ortiz", email: "sam.ortiz@example.com", confirmed: true, personId: "p_sam", invitee: 0, must: true, cells: paint((d, r) => (d === 1 && r >= 2 && r < 8) || (d === 3 && r >= 10) ? "1" : d === 2 && r < 4 ? "2" : "0"), answers: { qside: "Staff" }, at: AT(-5, 9), updatedAt: AT(-5, 9) },
  { _id: "a_dana", name: "Dana Lee", email: "dana.lee@example.com", confirmed: true, personId: "p_dana", invitee: 1, must: true, cells: paint((d, r) => (d === 1 && r >= 0 && r < 6) || (d === 3 && r >= 8) ? "1" : "0"), answers: { qside: "Staff" }, at: AT(-4, 14), updatedAt: AT(-4, 14) },
  { _id: "a_priya", name: "Priya Raman", email: "priya@example.com", confirmed: true, personId: "p_priya", invitee: 2, must: false, cells: paint((d, r) => (d === 1 && r >= 2 && r < 4) ? "2" : d === 1 && r >= 4 && r < 10 ? "1" : d === 3 ? "1" : "0"), answers: { qside: "Players" }, at: AT(-4, 16), updatedAt: AT(-4, 16) },
  { _id: "a_jordan", name: "Jordan Wells", email: "jordan.wells@example.com", confirmed: false, must: false, cells: paint((d, r) => (d === 1 && r < 8) || d === 4 ? "1" : "0"), answers: { qside: "Players" }, at: AT(-1, 11), updatedAt: AT(-1, 11) },
];

/** His own busy time across every job: Monday's first hour and a half, Tuesday at 1:00, Wednesday's morning. */
export const BUSY = CELLS.map((c) => {
  const d = Math.floor(c.i / ROWS);
  const r = c.i % ROWS;
  return (d === 0 && r < 3) || (d === 1 && r >= 8 && r < 10) || (d === 2 && r < 6) ? "1" : "0";
}).join("");

export const INVITEE_STATES: InviteeState[] = [
  { ...INVITEES[0]!, state: "free", answerId: "a_sam" },
  { ...INVITEES[1]!, state: "free", answerId: "a_dana" },
  { ...INVITEES[2]!, state: "if-needed", answerId: "a_priya" },
  { ...INVITEES[3]!, state: "no-answer" },
  { ...INVITEES[4]!, state: "no-answer" },
  { ...INVITEES[5]!, state: "no-answer" },
];

const run = (day: number, from: number, to: number, free: string[], ifNeeded: string[], cant: string[], lostMust: string[] = []): Ranked => ({
  start: cellOf(day, from),
  cells: Array.from({ length: to - from }, (_, k) => cellOf(day, from + k)),
  from: CELLS[cellOf(day, from)]!.start!,
  to: CELLS[cellOf(day, to - 1)]!.end!,
  free,
  ifNeeded,
  cant,
  lostMust,
  mine: false,
});

export const RANKED: Ranked[] = [
  run(1, 4, 6, ["a_sam", "a_dana", "a_priya", "a_jordan"], [], []),
  run(1, 2, 4, ["a_sam", "a_dana", "a_jordan"], ["a_priya"], []),
  run(3, 10, 14, ["a_sam", "a_dana", "a_priya"], [], ["a_jordan"]),
  run(1, 6, 8, ["a_sam", "a_priya", "a_jordan"], [], ["a_dana"], ["a_dana"]),
  { ...run(4, 0, 2, ["a_jordan"], [], ["a_sam", "a_dana", "a_priya"], ["a_sam", "a_dana"]) },
];

export const REPORT: PollReport = { poll: POLL, cells: CELLS, busy: BUSY, answers: ANSWERS, invitees: INVITEE_STATES, ranked: RANKED };

/** A days poll: five dates, no times; one answer a day each. */
export const DAYS_REPORT: PollReport = (() => {
  const dates = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
  const cells: Cell[] = dates.map((date, i) => ({ i, date, label: new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(Date.parse(`${date}T12:00:00Z`)) }));
  const marks = ["01110", "11100", "01210", "00111"];
  const answers = ANSWERS.map((a, k) => ({ ...a, cells: marks[k]! }));
  const run = (i: number, free: string[], ifNeeded: string[], cant: string[]): Ranked => ({ start: i, cells: [i], date: dates[i], free, ifNeeded, cant, lostMust: cant.filter((id) => id === "a_sam" || id === "a_dana"), mine: false });
  return {
    poll: { ...POLL, _id: "poll_days", title: "Spring LAN load-in", mode: "days", dates, window: undefined, length: 120, onlyFree: false },
    cells,
    busy: "00000",
    answers,
    invitees: INVITEE_STATES,
    ranked: [run(2, ["a_sam", "a_dana", "a_jordan"], ["a_priya"], []), run(1, ["a_sam", "a_dana", "a_priya"], [], ["a_jordan"]), run(3, ["a_priya", "a_jordan"], [], ["a_sam", "a_dana"])],
  };
})();

/** A weekly poll: Tuesdays and Thursdays, 3 to 5 PM. */
export const WEEKLY_REPORT: PollReport = (() => {
  const cells: Cell[] = [2, 4].flatMap((weekday, d) => Array.from({ length: 4 }, (_, r) => ({ i: d * 4 + r, weekday, minute: 900 + r * 30, label: `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]} ${clock(900 + r * 30)}` })));
  const marks = ["11110011", "01110111", "21100000", "11001111"];
  const answers = ANSWERS.map((a, k) => ({ ...a, cells: marks[k]! }));
  const run = (from: number, to: number, free: string[], ifNeeded: string[], cant: string[]): Ranked => ({ start: from, cells: Array.from({ length: to - from }, (_, k) => from + k), free, ifNeeded, cant, lostMust: [], mine: false });
  return {
    poll: { ...POLL, _id: "poll_weekly", title: "Weekly captains sync", mode: "weekly", dates: undefined, weekdays: [2, 4], window: { from: 900, to: 1020 }, length: 30 },
    cells,
    busy: "00000000",
    answers,
    invitees: INVITEE_STATES,
    ranked: [run(1, 3, ["a_sam", "a_dana", "a_jordan"], ["a_priya"], []), run(6, 8, ["a_sam", "a_dana", "a_jordan"], [], ["a_priya"])],
  };
})();
