import type { AnswerRow, Cell, InviteeState, PollDoc, PollReport, Ranked } from "@shared/work/meet";
import { addDate, allDayPick, clockIn, dateIn, dateWords, dayIn, minuteIn, minuteWords, setPick, spanIn, spanOf, weekdayOf, WEEKDAY_NAMES, WEEKDAY_SHORT } from "@shared/work/meet";

/**
 * A poll's report as the screen reads it (docs/agents/work-meet.md "The report"), pure for its tests: the grid's
 * columns and rows from the cells, a best time's words, who each person is at a time, who Pick ticks, and the
 * table Copy and Export CSV write. A visitor's words appear only as data: a name, an answer, never an instruction.
 */

// ── the grid ───────────────────────────────────────────────────────────

export interface GridColumn {
  key: string;
  /** "Mon" over "14", or "Tue" alone for a weekly poll */
  weekday: string;
  date: string | null;
  /** the cell index at each row, or null where the day has none (a spring-forward hour) */
  cells: (number | null)[];
}
export interface Grid {
  columns: GridColumn[];
  /** each row's time words ("9:00 AM"); empty for a days poll's one row */
  rows: { key: string; label: string; minute: number | null }[];
}

/**
 * Where each cell sits: its day's column and its time's row, in the poll's zone. LifeOS labels every cell ("9:00 AM";
 * on the repeated hour of a fall-back night "1:00 AM CDT" and "1:00 AM CST", two rows): a times row is its minute and
 * its label, a weekly row its minute alone (its label names the weekday, which is the column).
 */
function placeOf(cell: Cell, poll: Pick<PollDoc, "mode" | "zone">): { column: string; weekday: string; date: string | null; row: string; minute: number | null; label: string } {
  if (poll.mode === "days") return { column: cell.date ?? String(cell.i), weekday: cell.date ? WEEKDAY_SHORT[new Date(`${cell.date}T12:00:00Z`).getUTCDay()]! : "", date: cell.date ?? null, row: "day", minute: null, label: "" };
  if (poll.mode === "weekly") return { column: `w${cell.weekday ?? 0}`, weekday: WEEKDAY_SHORT[cell.weekday ?? 0]!, date: null, row: String(cell.minute ?? 0), minute: cell.minute ?? 0, label: minuteWords(cell.minute ?? 0) };
  const start = cell.start ?? 0;
  const date = cell.date ?? dateIn(start, poll.zone);
  const minute = cell.minute ?? minuteIn(start, poll.zone);
  const label = cell.label ?? minuteWords(minute);
  return { column: date, weekday: WEEKDAY_SHORT[new Date(`${date}T12:00:00Z`).getUTCDay()]!, date, row: `${minute}|${label}`, minute, label };
}

export function gridOf(cells: readonly Cell[], poll: Pick<PollDoc, "mode" | "zone">): Grid {
  const columns = new Map<string, { weekday: string; date: string | null; at: Map<string, number> }>();
  const rows = new Map<string, { minute: number | null; label: string; first: number }>();
  for (const cell of cells) {
    const place = placeOf(cell, poll);
    let column = columns.get(place.column);
    if (!column) columns.set(place.column, (column = { weekday: place.weekday, date: place.date, at: new Map() }));
    column.at.set(place.row, cell.i);
    // A repeated hour's two rows keep the order their instants have.
    if (!rows.has(place.row)) rows.set(place.row, { minute: place.minute, label: place.label, first: cell.start ?? cell.i });
  }
  const rowKeys = [...rows.entries()].sort((a, b) => (a[1].minute ?? 0) - (b[1].minute ?? 0) || a[1].first - b[1].first);
  const columnKeys = [...columns.keys()].sort((a, b) => (poll.mode === "weekly" ? Number(a.slice(1)) - Number(b.slice(1)) : a.localeCompare(b)));
  return {
    columns: columnKeys.map((key) => {
      const column = columns.get(key)!;
      return { key, weekday: column.weekday, date: column.date, cells: rowKeys.map(([row]) => column.at.get(row) ?? null) };
    }),
    rows: rowKeys.map(([key, row]) => ({ key, minute: row.minute, label: row.label })),
  };
}

/** A cell's name for a reader and for the line under the grid: "Tue, Dec 15, 10:00 AM". */
export function cellWords(cell: Cell, poll: Pick<PollDoc, "mode" | "zone">): string {
  if (poll.mode === "days") return cell.date ? dateWords(cell.date) : "";
  if (poll.mode === "weekly") return `${WEEKDAY_NAMES[cell.weekday ?? 0]}s, ${minuteWords(cell.minute ?? 0)}`;
  return `${dayIn(cell.start ?? 0, poll.zone)}, ${cell.label ?? clockIn(cell.start ?? 0, poll.zone)}`;
}

// ── a best time in words ───────────────────────────────────────────────

/** "Tue, Dec 15" and "9:00 to 10:00 AM": a run's day and its span, as the ranked row's first line says them. */
export function runWords(run: Pick<Ranked, "cells">, report: Pick<PollReport, "cells" | "poll">): { day: string; span: string } {
  const first = report.cells[run.cells[0] ?? 0];
  const last = report.cells[run.cells.at(-1) ?? 0];
  const { poll } = report;
  if (!first || !last) return { day: "", span: "" };
  if (poll.mode === "days") return { day: first.date ? dateWords(first.date) : "", span: first.date === last.date ? "All day" : `to ${last.date ? dateWords(last.date) : ""}` };
  if (poll.mode === "weekly") return { day: `${WEEKDAY_NAMES[first.weekday ?? 0]}s`, span: spanOf(minuteWords(first.minute ?? 0), minuteWords((last.minute ?? 0) + poll.slot)) };
  return { day: dayIn(first.start ?? 0, poll.zone), span: spanOf(clockIn(first.start ?? 0, poll.zone), clockIn(last.end ?? last.start ?? 0, poll.zone)) };
}

/**
 * The cells the meeting a pick made covers, read from its saved start and end, never from the best time around it: a
 * times poll's cells that start inside it, a days poll's date or dates, a weekly poll's weekday at the minutes it
 * spans on the poll's clock. None while nothing is set.
 */
export function meetingCells(report: Pick<PollReport, "cells" | "poll">): number[] {
  const { poll, cells } = report;
  const set = setPick(poll);
  if (!set) return [];
  if (poll.mode === "times") return cells.filter((c) => c.start !== undefined && set.start <= c.start && c.start < set.end).map((c) => c.i);
  if (poll.mode === "days") {
    const from = dateIn(set.start, poll.zone);
    const to = dateIn(set.end - 1, poll.zone);
    return cells.filter((c) => !!c.date && from <= c.date && c.date <= to).map((c) => c.i);
  }
  const day = weekdayOf(dateIn(set.start, poll.zone));
  const from = minuteIn(set.start, poll.zone);
  const to = from + Math.round((set.end - set.start) / 60_000);
  return cells.filter((c) => c.weekday === day && c.minute !== undefined && from <= c.minute && c.minute < to).map((c) => c.i);
}

/**
 * The meeting a pick made as a best time's row: its own cells, who is free, if needed and not then, and its words from
 * its saved start and end ("Tue, Dec 15", "11:00 to 11:30 AM"; a dated day even on a weekly poll), whether or not
 * LifeOS still ranks it. Null while nothing is set, or when it covers no cell of the grid.
 */
export function meetingRun(report: Pick<PollReport, "cells" | "poll" | "answers" | "busy">): { run: Ranked; day: string; span: string } | null {
  const set = setPick(report.poll);
  const cells = meetingCells(report);
  if (!set || !cells.length) return null;
  const at = (state: string) => report.answers.filter((a) => answerAt(a, cells) === state);
  const cant = at("cant");
  const allDay = allDayPick(report.poll.mode, set);
  return {
    run: { start: cells[0]!, cells, free: at("free").map((a) => a._id), ifNeeded: at("if-needed").map((a) => a._id), cant: cant.map((a) => a._id), lostMust: cant.filter((a) => a.must).map((a) => a._id), mine: cells.some((i) => report.busy[i] === "1") },
    day: allDay ? dateWords(dateIn(set.start, report.poll.zone)) : dayIn(set.start, report.poll.zone),
    span: allDay ? "All day" : spanIn(set.start, set.end, report.poll.zone),
  };
}

/**
 * A best time as it stands at `now`, or null once it has passed. A times run keeps the cells still ahead while the
 * meeting fits in them, so 11:00 AM to 12:00 PM at 11:05 is 11:30 AM to 12:00 PM, still a time to pick; a days run
 * passes with its date in the poll's zone; a weekly run is wall-clock times with no date, and never passes.
 */
export function runAhead(run: Ranked, report: Pick<PollReport, "cells" | "poll">, now: number): Ranked | null {
  const { poll, cells } = report;
  if (poll.mode === "weekly") return run;
  if (poll.mode === "days") {
    const date = cells[run.cells[0] ?? -1]?.date;
    return date && date < dateIn(now, poll.zone) ? null : run;
  }
  const ahead = run.cells.filter((i) => (cells[i]?.start ?? 0) > now);
  if (ahead.length === run.cells.length) return run;
  const left = { ...run, start: ahead[0] ?? run.start, cells: ahead, ...(run.from !== undefined && ahead.length ? { from: cells[ahead[0]!]?.start } : {}) };
  return startsIn(left, report).length ? left : null;
}

/** A person's first name for a line of names, the whole name when it is one word. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** An answer's name in a line of names: an address not confirmed is said with it, wherever the name stands. */
export const answerName = (a: Pick<AnswerRow, "name" | "confirmed">): string => (a.confirmed ? firstName(a.name) : `${firstName(a.name)}\u00a0(not\u00a0confirmed)`);

/** "Sam", "Sam and Dana", "Sam, Dana and Priya". */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Who a run fits and who it loses: the line under its time, and the line under that in `warning` when a must-attend person can't. */
export function fitsWords(run: Ranked, answers: readonly AnswerRow[]): { fits: string; lost: string | null; cant: string | null } {
  const name = new Map(answers.map((a) => [a._id, answerName(a)]));
  const named = (ids: readonly string[]) => namesLine(ids.map((id) => name.get(id) ?? "Someone"));
  // Counted against the answers there are, never the people asked ("3 of 6 answered" is the Asked line's own count).
  const total = answers.length;
  // One answer is "the one answer", never "1 of 1 answers"; all of several are "All 4"; none is "No one".
  let fits = run.free.length === 0 ? "No one free" : total === 1 ? "The one answer is free" : run.free.length === total ? `All ${total} answers free` : `${run.free.length} of ${total} answers free`;
  if (run.ifNeeded.length) fits += `, ${named(run.ifNeeded)} if needed`;
  if (run.mine) fits += ", but you are busy";
  const lostIds = new Set(run.lostMust);
  const lost = run.lostMust.length ? `${named(run.lostMust)} must attend and can't` : null;
  const others = run.cant.filter((id) => !lostIds.has(id));
  const cant = others.length ? `${named(others)} can't` : null;
  return { fits, lost, cant };
}

// ── a person at a time ─────────────────────────────────────────────────

export type PersonAt = "free" | "if-needed" | "cant" | "no-answer";
export const PERSON_WORDS: Record<PersonAt, string> = { free: "Free", "if-needed": "If needed", cant: "Can't", "no-answer": "No answer yet" };

/** Where one answer stands in a run: free in every cell, if needed in some, else can't. */
export function answerAt(answer: Pick<AnswerRow, "cells">, cells: readonly number[]): Exclude<PersonAt, "no-answer"> {
  const marks = cells.map((i) => answer.cells[i] ?? "0");
  if (marks.every((m) => m === "1")) return "free";
  if (marks.every((m) => m === "1" || m === "2")) return "if-needed";
  return "cant";
}

/** One row of the people a report names: the people asked, in his order, then anyone else who answered. */
export interface Person {
  key: string;
  name: string;
  email?: string;
  must: boolean;
  answer: AnswerRow | null;
  /** asked by him (an invitee), as against someone who came by the link */
  asked: boolean;
}
export function peopleOf(report: Pick<PollReport, "invitees" | "answers">): Person[] {
  const byId = new Map(report.answers.map((a) => [a._id, a]));
  const asked: Person[] = report.invitees.map((p: InviteeState, i) => ({ key: `invitee:${i}`, name: p.name, email: p.email, must: p.must, answer: p.answerId ? (byId.get(p.answerId) ?? null) : null, asked: true }));
  const taken = new Set(report.invitees.map((p) => p.answerId).filter(Boolean));
  const others: Person[] = report.answers.filter((a) => !taken.has(a._id)).map((a) => ({ key: a._id, name: a.name, ...(a.email ? { email: a.email } : {}), must: false, answer: a, asked: false }));
  return [...asked, ...others];
}

// ── Pick ───────────────────────────────────────────────────────────────

/**
 * Who Pick ticks for a run (the plan's rule): everyone free or "if needed" there whose address is proven, and the
 * people asked who have not answered; never anyone who can't, nor an answer whose address is not proven ("says they
 * are"), which LifeOS would not invite.
 */
export function pickTicks(people: readonly Person[], cells: readonly number[]): Map<string, { ticked: boolean; at: PersonAt; proven: boolean }> {
  const out = new Map<string, { ticked: boolean; at: PersonAt; proven: boolean }>();
  for (const p of people) {
    if (!p.answer) {
      out.set(p.key, { ticked: p.asked && !!p.email, at: "no-answer", proven: p.asked });
      continue;
    }
    const at = answerAt(p.answer, cells);
    const proven = p.answer.confirmed && !!p.answer.email;
    out.set(p.key, { ticked: proven && at !== "cant", at, proven });
  }
  return out;
}

/**
 * Whether a best time offers a span other than the set meeting's own, so a Move to it moves something: a times run any
 * start but the saved one; a days run always (its start is his to type, or all day); a weekly run always (its Day
 * offers the weeks ahead). Every run does while nothing is set.
 */
export function offersMove(run: Pick<Ranked, "cells">, report: Pick<PollReport, "cells" | "poll">): boolean {
  const set = setPick(report.poll);
  if (!set || report.poll.mode !== "times") return true;
  return startsIn(run, report).some((start) => start !== set.start || start + report.poll.length * 60_000 !== set.end);
}

/** The starts a run offers a meeting of `length` minutes, each a cell's start the meeting still fits after. */
export function startsIn(run: Pick<Ranked, "cells">, report: Pick<PollReport, "cells" | "poll">): number[] {
  const cells = run.cells.map((i) => report.cells[i]).filter((c): c is Cell => !!c && c.start !== undefined);
  const end = cells.at(-1)?.end ?? 0;
  return cells.map((c) => c.start!).filter((start) => start + report.poll.length * 60_000 <= end);
}

/** The next `count` dates of a weekday from `today` on: the days Pick offers a weekly poll's one meeting. */
export function datesOfWeekday(weekday: number, today: string, count = 8): string[] {
  const out: string[] = [];
  for (let day = today; out.length < count; day = addDate(day, 1)) if (new Date(`${day}T12:00:00Z`).getUTCDay() === weekday) out.push(day);
  return out;
}

// ── Copy as a table, Export CSV ────────────────────────────────────────

/**
 * The report as rows: a header (the time, each person by name, how many are free), then one row a cell, each
 * person's answer in words. A visitor's name is a cell of data like any other.
 */
export function tableOf(report: PollReport): string[][] {
  const people = report.answers;
  const header = ["Time", ...people.map((a) => a.name), "Free"];
  const rows = report.cells.map((cell) => {
    const marks = people.map((a) => (a.cells[cell.i] === "1" ? "Free" : a.cells[cell.i] === "2" ? "If needed" : ""));
    return [cellWords(cell, report.poll), ...marks, String(marks.filter((m) => m === "Free").length)];
  });
  return [header, ...rows];
}

/**
 * A cell a sheet would run as a formula made inert: a visitor types their own name, so a field that starts with
 * = + - @, a tab or a carriage return takes a leading quote, in Copy and in the CSV alike.
 */
export const inert = (text: string): string => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** Tab-separated, as a sheet or a document takes a pasted table; every field inert. */
export const tsvOf = (rows: readonly string[][]): string => rows.map((row) => row.map((cell) => inert(cell).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");

/** RFC 4180: a field with a comma, a quote or a line break in quotes, its quotes doubled; every field inert. */
export function csvOf(rows: readonly string[][]): string {
  const field = (text: string): string => {
    const safe = inert(text);
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return rows.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}

/** A file name from his title: no character a file system refuses. */
export const fileNameOf = (title: string): string => `${title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Poll"}.csv`;
