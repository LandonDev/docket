import { describe, expect, it } from "vitest";
import type { AnswerRow, Cell, PollReport } from "@shared/work/meet";
import { answerAt, cellWords, meetingCells, meetingRun, offersMove, csvOf, datesOfWeekday, fileNameOf, fitsWords, gridOf, namesLine, peopleOf, pickTicks, runAhead, runWords, startsIn, tableOf, tsvOf } from "./report";
import { AT, CELLS, DAYS_REPORT, POLL, RANKED, REPORT, ROWS, WEEKLY_REPORT } from "./samples";

const answer = (id: string, name: string, cells: string, over: Partial<AnswerRow> = {}): AnswerRow => ({ _id: id, name, email: `${id}@example.com`, confirmed: true, must: false, cells, answers: {}, at: 0, updatedAt: 0, ...over });

describe("the grid", () => {
  it("lays a times poll a column a day and a row a slot, in the poll's zone", () => {
    const grid = gridOf(CELLS, POLL);
    expect(grid.columns.map((c) => `${c.weekday} ${c.date}`)).toEqual(["Mon 2026-12-14", "Tue 2026-12-15", "Wed 2026-12-16", "Thu 2026-12-17", "Fri 2026-12-18"]);
    expect(grid.rows).toHaveLength(ROWS);
    expect(grid.rows[0]!.label).toBe("9:00 AM");
    expect(grid.rows.at(-1)!.label).toBe("4:30 PM");
    expect(grid.columns[1]!.cells[0]).toBe(ROWS);
    // LifeOS labels every cell: its label is the row's words and a cell's time, never said twice.
    expect(cellWords(CELLS[0]!, POLL)).toBe("Mon, Dec 14, 9:00 AM");
  });

  it("keeps a weekly poll's rows by minute alone, its label naming the weekday that is the column", () => {
    const grid = gridOf(WEEKLY_REPORT.cells, WEEKLY_REPORT.poll);
    expect(grid.rows.map((r) => r.label)).toEqual(["3:00 PM", "3:30 PM", "4:00 PM", "4:30 PM"]);
    expect(grid.columns.map((c) => c.weekday)).toEqual(["Tue", "Thu"]);
    expect(grid.columns.every((c) => c.cells.every((i) => i !== null))).toBe(true);
  });

  it("gives the repeated hour of a fall-back night two rows, each labelled with its zone", () => {
    const night: Cell[] = [
      { i: 0, start: Date.UTC(2026, 10, 1, 6), end: 0, date: "2026-11-01", minute: 60, label: "1:00 AM CDT" },
      { i: 1, start: Date.UTC(2026, 10, 1, 7), end: 0, date: "2026-11-01", minute: 60, label: "1:00 AM CST" },
    ];
    expect(gridOf(night, POLL).rows.map((r) => r.label)).toEqual(["1:00 AM CDT", "1:00 AM CST"]);
  });

  it("lays a days poll as one row of days, and a weekly poll by weekday", () => {
    const days: Cell[] = ["2026-12-14", "2026-12-16"].map((date, i) => ({ i, date }));
    const g = gridOf(days, { mode: "days", zone: POLL.zone });
    expect(g.rows).toHaveLength(1);
    expect(g.columns.map((c) => c.weekday)).toEqual(["Mon", "Wed"]);
    const weekly: Cell[] = [
      { i: 0, weekday: 3, minute: 540 },
      { i: 1, weekday: 1, minute: 540 },
      { i: 2, weekday: 1, minute: 570 },
    ];
    const w = gridOf(weekly, { mode: "weekly", zone: POLL.zone });
    expect(w.columns.map((c) => c.weekday)).toEqual(["Mon", "Wed"]);
    expect(w.columns[1]!.cells).toEqual([0, null]);
  });
});

describe("a best time in words", () => {
  it("says the day and the run's span, then who it fits", () => {
    expect(runWords(RANKED[0]!, REPORT)).toEqual({ day: "Tue, Dec 15", span: "11:00 AM to 12:00 PM" });
    expect(fitsWords(RANKED[0]!, REPORT.answers)).toEqual({ fits: "All 4 answers free", lost: null, cant: null });
    expect(fitsWords(RANKED[1]!, REPORT.answers)).toEqual({ fits: "3 of 4 answers free, Priya if needed", lost: null, cant: null });
    expect(fitsWords(RANKED[2]!, REPORT.answers)).toEqual({ fits: "3 of 4 answers free", lost: null, cant: "Jordan\u00a0(not\u00a0confirmed) can't" });
  });

  // Every count a best time can carry: none, one of one, some, all of several, and a list of names of every length.
  it.each([
    [["a_sam"], 1, "The one answer is free"],
    [[], 1, "No one free"],
    [[], 4, "No one free"],
    [["a_sam"], 4, "1 of 4 answers free"],
    [["a_sam", "a_dana", "a_priya"], 4, "3 of 4 answers free"],
    [["a_sam", "a_dana", "a_priya", "a_jordan"], 4, "All 4 answers free"],
    [["a_sam", "a_dana"], 2, "All 2 answers free"],
  ])("says free %j of %i answers as \"%s\"", (free, total, words) => {
    const answers = REPORT.answers.slice(0, total);
    expect(fitsWords({ ...RANKED[0]!, free, ifNeeded: [], cant: [], lostMust: [], mine: false }, answers).fits).toBe(words);
  });

  it.each([
    [[], ""],
    [["Sam"], "Sam"],
    [["Sam", "Dana"], "Sam and Dana"],
    [["Sam", "Dana", "Priya"], "Sam, Dana and Priya"],
    [["Sam", "Dana", "Priya", "Jordan (not confirmed)"], "Sam, Dana, Priya and Jordan (not confirmed)"],
  ])("lists %j as \"%s\"", (names, words) => {
    expect(namesLine(names)).toBe(words);
  });

  it("names a must-attend person a time loses apart from the rest", () => {
    expect(fitsWords(RANKED[3]!, REPORT.answers).lost).toBe("Dana must attend and can't");
    expect(fitsWords(RANKED[4]!, REPORT.answers)).toEqual({ fits: "1 of 4 answers free", lost: "Sam and Dana must attend and can't", cant: "Priya can't" });
    expect(fitsWords({ ...RANKED[0]!, mine: true }, REPORT.answers).fits).toBe("All 4 answers free, but you are busy");
    expect(namesLine(["Sam", "Dana", "Priya"])).toBe("Sam, Dana and Priya");
  });

  it("says a days run by its dates and a weekly one by its weekday", () => {
    const days: PollReport = { ...REPORT, poll: { ...POLL, mode: "days" }, cells: [{ i: 0, date: "2026-12-14" }, { i: 1, date: "2026-12-15" }] };
    expect(runWords({ cells: [0] }, days)).toEqual({ day: "Mon, Dec 14", span: "All day" });
    const weekly: PollReport = { ...REPORT, poll: { ...POLL, mode: "weekly" }, cells: [{ i: 0, weekday: 2, minute: 600 }, { i: 1, weekday: 2, minute: 630 }] };
    expect(runWords({ cells: [0, 1] }, weekly)).toEqual({ day: "Tuesdays", span: "10:00 to 11:00 AM" });
  });
});

describe("a time gone by", () => {
  it("keeps what is left of a times run while the meeting still fits, a days run until its date is behind, a weekly run always", () => {
    // 11:00 AM to 12:00 PM for a half hour's meeting: whole before 11:00, its second half hour after, gone at 11:30.
    const run = RANKED[0]!;
    expect(runAhead(run, REPORT, AT(1, 10, 59))).toBe(run);
    expect(runAhead(run, REPORT, AT(1, 11, 5))).toMatchObject({ start: ROWS + 5, cells: [ROWS + 5], from: AT(1, 11, 30), free: run.free });
    expect(runAhead(run, REPORT, AT(1, 11, 30))).toBeNull();
    // An hour's meeting does not fit the half hour left.
    expect(runAhead(run, { ...REPORT, poll: { ...POLL, length: 60 } }, AT(1, 11, 5))).toBeNull();
    const days: PollReport = { ...REPORT, poll: { ...POLL, mode: "days" }, cells: [{ i: 0, date: "2026-12-15" }] };
    const day = { ...run, start: 0, cells: [0] };
    expect(runAhead(day, days, AT(1, 23))).toBe(day);
    expect(runAhead(day, days, AT(2, 1))).toBeNull();
    expect(runAhead(WEEKLY_REPORT.ranked[0]!, WEEKLY_REPORT, AT(30, 0))).toBe(WEEKLY_REPORT.ranked[0]);
  });
});

describe("a person at a time", () => {
  it("is free only when free in every cell of it, if needed when some are, else can't", () => {
    expect(answerAt({ cells: "1112" }, [0, 1, 2])).toBe("free");
    expect(answerAt({ cells: "1112" }, [2, 3])).toBe("if-needed");
    expect(answerAt({ cells: "1102" }, [1, 2])).toBe("cant");
  });

  it("lists the people asked in his order, then anyone else who answered", () => {
    const people = peopleOf(REPORT);
    expect(people.map((p) => p.name)).toEqual(["Sam Ortiz", "Dana Lee", "Priya Raman", "Jordan Wells", "Tom Beck", "Maya Chen", "Jordan Wells"]);
    expect(people.filter((p) => !p.asked).map((p) => p.answer?._id)).toEqual(["a_jordan"]);
    expect(people[3]!.answer).toBeNull();
  });
});

describe("who Pick ticks", () => {
  const people = [
    { key: "free", name: "Free", email: "free@example.com", must: false, asked: true, answer: answer("free", "Free", "11") },
    { key: "maybe", name: "Maybe", email: "maybe@example.com", must: false, asked: true, answer: answer("maybe", "Maybe", "21") },
    { key: "cant", name: "Cant", email: "cant@example.com", must: true, asked: true, answer: answer("cant", "Cant", "01") },
    { key: "silent", name: "Silent", email: "silent@example.com", must: false, asked: true, answer: null },
    { key: "says", name: "Says", email: "says@example.com", must: false, asked: false, answer: answer("says", "Says", "11", { confirmed: false }) },
    { key: "link", name: "Link", email: "link@example.com", must: false, asked: false, answer: answer("link", "Link", "11") },
  ];
  const ticks = pickTicks(people, [0, 1]);
  it("ticks those free and if needed with a proven address, and those asked who have not answered", () => {
    expect(ticks.get("free")).toEqual({ ticked: true, at: "free", proven: true });
    expect(ticks.get("maybe")).toEqual({ ticked: true, at: "if-needed", proven: true });
    expect(ticks.get("silent")).toEqual({ ticked: true, at: "no-answer", proven: true });
    expect(ticks.get("link")!.ticked).toBe(true);
  });
  it("leaves unticked anyone who can't, and an answer whose address is not proven", () => {
    expect(ticks.get("cant")).toEqual({ ticked: false, at: "cant", proven: true });
    expect(ticks.get("says")).toEqual({ ticked: false, at: "free", proven: false });
  });
});

describe("where a picked meeting starts", () => {
  it("offers each start the meeting still fits after, in a run longer than it", () => {
    // Thursday 2:00 to 4:00 PM holds a half hour four ways.
    expect(startsIn(RANKED[2]!, REPORT)).toEqual([AT(3, 14), AT(3, 14, 30), AT(3, 15), AT(3, 15, 30)]);
    expect(startsIn(RANKED[0]!, { ...REPORT, poll: { ...POLL, length: 60 } })).toEqual([AT(1, 11)]);
  });
  it("offers a weekly poll's first meeting on its weekday from today", () => {
    expect(datesOfWeekday(2, "2026-12-14", 3)).toEqual(["2026-12-15", "2026-12-22", "2026-12-29"]);
  });
});

describe("Copy as a table and Export CSV", () => {
  it("write a row a slot: its time, each person's answer in words, and how many are free", () => {
    const rows = tableOf(REPORT);
    expect(rows[0]).toEqual(["Time", "Sam Ortiz", "Dana Lee", "Priya Raman", "Jordan Wells", "Free"]);
    expect(rows).toHaveLength(CELLS.length + 1);
    // Tue 11:00 AM: everyone free.
    expect(rows[1 + ROWS + 4]).toEqual(["Tue, Dec 15, 11:00 AM", "Free", "Free", "Free", "Free", "4"]);
    // Tue 10:00 AM: Priya if needed.
    expect(rows[1 + ROWS + 2]).toEqual(["Tue, Dec 15, 10:00 AM", "Free", "Free", "If needed", "Free", "3"]);
    expect(tsvOf(rows).split("\n")[0]).toBe("Time\tSam Ortiz\tDana Lee\tPriya Raman\tJordan Wells\tFree");
  });

  it("quote what needs quoting, and leave no formula for a sheet to run", () => {
    expect(csvOf([["Time", "Lee, Dana", 'Sam "SO" Ortiz', "=HYPERLINK(1)", "-2"]])).toBe('Time,"Lee, Dana","Sam ""SO"" Ortiz",\'=HYPERLINK(1),\'-2\r\n');
    expect(tsvOf([["a\tb", "c\nd"]])).toBe("a b\tc d");
    // Copy as a table is as inert as the CSV: a name a visitor typed never runs in the sheet it is pasted into.
    expect(tsvOf([["=HYPERLINK(1)", "@x", "\tlead"]])).toBe("'=HYPERLINK(1)\t'@x\t' lead");
    expect(fileNameOf('Spring: "LAN" call?')).toBe("Spring LAN call.csv");
  });
});

describe("the samples the pictures draw", () => {
  // LifeOS ranks the best times from the answers; a sample that says otherwise draws a picture that contradicts itself.
  it.each([
    ["times", REPORT],
    ["days", DAYS_REPORT],
    ["weekly", WEEKLY_REPORT],
  ] as const)("%s: each best time's free, if-needed and can't are what the answers say at its cells", (_, report) => {
    for (const run of report.ranked) {
      const at = (id: string) => answerAt(report.answers.find((a) => a._id === id)!, run.cells);
      expect(run.free.map(at), `free at ${run.cells}`).toEqual(run.free.map(() => "free"));
      expect(run.ifNeeded.map(at), `if needed at ${run.cells}`).toEqual(run.ifNeeded.map(() => "if-needed"));
      expect(run.cant.map(at), `can't at ${run.cells}`).toEqual(run.cant.map(() => "cant"));
    }
  });
});

describe("the meeting a pick made", () => {
  // Read from its saved start and end, never the best time around it: nothing set, a time inside a longer run, a time
  // no best time holds, a whole day, a weekly poll's dated meeting.
  it.each([
    ["nothing set", REPORT, []],
    ["half an hour inside the best time", { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 11, 30) } } }, [ROWS + 4]],
    ["the whole best time", { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 12) } } }, [ROWS + 4, ROWS + 5]],
    ["a time no best time holds", { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(0, 9), end: AT(0, 9, 30) } } }, [0]],
    ["a time outside the grid", { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(0, 6), end: AT(0, 6, 30) } } }, []],
    ["a whole day", { ...DAYS_REPORT, poll: { ...DAYS_REPORT.poll, state: "picked" as const, picked: { start: AT(2, 0), end: AT(3, 0), allDay: true } } }, [2]],
    ["a weekly poll's Thursday at 4:00 PM", { ...WEEKLY_REPORT, poll: { ...WEEKLY_REPORT.poll, state: "picked" as const, picked: { start: AT(3, 16), end: AT(3, 16, 30) } } }, [6]],
  ] as const)("covers the cells of %s", (_, report, cells) => {
    expect(meetingCells(report as PollReport)).toEqual(cells);
  });

  it("words the meeting from its own start and end, and says who is free then", () => {
    const set = meetingRun({ ...REPORT, poll: { ...POLL, state: "picked", picked: { start: AT(1, 11), end: AT(1, 11, 30) } } })!;
    expect([set.day, set.span]).toEqual(["Tue, Dec 15", "11:00 to 11:30 AM"]);
    expect(set.run.free).toEqual(["a_sam", "a_dana", "a_priya", "a_jordan"]);
    const day = meetingRun({ ...DAYS_REPORT, poll: { ...DAYS_REPORT.poll, state: "picked", picked: { start: AT(2, 0), end: AT(3, 0) } } })!;
    expect([day.day, day.span]).toEqual(["Wed, Dec 16", "All day"]);
    const weekly = meetingRun({ ...WEEKLY_REPORT, poll: { ...WEEKLY_REPORT.poll, state: "picked", picked: { start: AT(3, 16), end: AT(3, 16, 30) } } })!;
    expect([weekly.day, weekly.span]).toEqual(["Thu, Dec 17", "4:00 to 4:30 PM"]);
    expect(meetingRun(REPORT)).toBeNull();
  });
});

describe("a best time to move the meeting to", () => {
  const set = (report: PollReport, start: number, end: number): PollReport => ({ ...report, poll: { ...report.poll, state: "picked", picked: { start, end } } });
  // A Move must move something: a best time stays one while it offers any span but the saved one.
  it.each([
    ["nothing set", REPORT, [ROWS + 4], true],
    ["a times best time with another start", set(REPORT, AT(1, 11), AT(1, 11, 30)), [ROWS + 4, ROWS + 5], true],
    ["a times best time of the meeting's own half hour alone", set(REPORT, AT(1, 11), AT(1, 11, 30)), [ROWS + 4], false],
    ["a times best time elsewhere", set(REPORT, AT(1, 11), AT(1, 11, 30)), [ROWS + 2, ROWS + 3], true],
    ["a whole day the meeting is on", set(DAYS_REPORT, AT(2, 9), AT(2, 11)), [2], true],
    ["a weekly time the meeting fills", set({ ...WEEKLY_REPORT, poll: { ...WEEKLY_REPORT.poll, length: 60 } }, AT(1, 15, 30), AT(1, 16, 30)), [1, 2], true],
  ] as const)("%s: %s", (_, report, cells, offers) => {
    expect(offersMove({ cells: [...cells] }, report)).toBe(offers);
  });
});
