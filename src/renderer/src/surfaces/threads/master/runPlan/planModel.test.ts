/** The run plan as the card draws it: what runs, what is next and what it waits for, what is done, and the line's one fact. */
import { describe, expect, it } from "vitest";
import { ASTRA, FABLE, MARKS, OPUS, answerOf, everyState, fixtureFacts, joinedThread, largePlan, liveStates, oneRoundPlan, openRoundPlan, planThread, smallPlan } from "./planFixture";
import { changedWords, pastWords, planView, readAlone, type PlanCardView, type PlanRow, type Section } from "./planModel";
import { afterWords, namesWord, reviewAsked, startsWords } from "./planWords";

const titles = (rows: readonly PlanRow[]): string[] => rows.map((row) => (row.is === "thread" ? row.thread.title : `${row.group.kind} ×${row.group.threads.length}`));
const shape = (sections: readonly Section[]) => sections.map((one) => [one.title, one.aside, titles(one.rows)]);
const row = (view: PlanCardView, title: string) => {
  for (const one of [...view.now, ...view.next, ...view.past]) {
    for (const r of one.rows) if (r.is === "thread" && r.thread.title === title) return r.thread;
    const done = one.done.find((r) => r.title === title);
    if (done) return done;
  }
  throw new Error(`no row "${title}"`);
};

describe("planView", () => {
  it("is null with no plan and no thread in the batch", () => {
    expect(planView(null, fixtureFacts())).toBeNull();
    expect(planView(answerOf(null), fixtureFacts())).toBeNull();
    expect(planView({ plan: null, joined: [] }, fixtureFacts())).toBeNull();
  });

  it("puts what runs first, then what is next with what it waits for, then the finished rounds", () => {
    const { answer, facts } = everyState();
    const view = planView(answer, facts)!;
    expect(shape(view.now)).toEqual([
      ["Round 2: Builds", "2 of 11 done", ["Offline maps: download", "Hut bookings: payment", "Photo resize on upload", "Fix the ferry times", "Trail data import", "Phone app: the map", "Offline maps: updates", "Sign in on the phone", "Search the index again"]],
    ]);
    expect(view.now[0]!.done.map((r) => r.title)).toEqual(["Error pages", "Ferry times on the cover"]);
    expect(shape(view.next)).toEqual([["Round 3: Last pass", "When round 2 lands", ["Speed pass on the site", "Check every page"]]]);
    expect(shape(view.past)).toEqual([["Round 1: Looks", "2 of 2 done", ["The trail picker", "How other guides sell maps"]]]);
    expect([view.done, view.total]).toEqual([4, 15]);
  });

  it("says each state in the board's own mark and word, and what a waiting thread waits for", () => {
    const { answer, facts } = everyState();
    const view = planView(answer, facts)!;
    const said = (title: string) => [row(view, title).mark?.word, row(view, title).mark?.state, row(view, title).notes];
    expect(said("Offline maps: download")).toEqual(["Working", "working", []]);
    expect(said("Hut bookings: payment")).toEqual(["Needs you", "waiting", []]);
    expect(said("Fix the ferry times")).toEqual(["Failed", "failed", []]);
    expect(said("Trail data import")).toEqual(["Queued", "queued", ["Waiting for a free slot"]]);
    expect(said("Phone app: the map")).toEqual(["Out of reach", "queued", []]);
    expect(said("Error pages")).toEqual(["Landed", "done", []]);
    expect(said("Offline maps: updates")).toEqual(["Waiting", "queued", ["after Offline maps: download and Hut bookings: payment"]]);
    expect(said("Sign in on the phone")).toEqual(["Could not start", "failed", ["That computer has no Xcode."]]);
    // Its round's heading says when it starts, so the row says nothing; a review shows only where one was asked for.
    expect(said("Speed pass on the site")).toEqual([undefined, undefined, []]);
    expect(said("Check every page")).toEqual([undefined, undefined, ["Council review"]]);
  });

  it("draws the threads its master started itself, in the round that ran, with a plan or with none", () => {
    const { answer, facts } = everyState();
    expect(row(planView(answer, facts)!, "Search the index again").sessionId).toBe("s-j1");
    const none = planView({ plan: null, joined: [joinedThread("x", null, "Faster first load"), joinedThread("y", null, "The share link")] }, fixtureFacts({ stateOf: () => MARKS.working }))!;
    expect(shape(none.now)).toEqual([[null, null, ["Faster first load", "The share link"]]]);
    // Beside a plan, one from outside every round stands in a plain group of its own.
    const plan = planView({ ...answerOf(smallPlan()), joined: [joinedThread("x", null, "Faster first load")] }, fixtureFacts({ stateOf: () => MARKS.working }))!;
    expect(shape(plan.now)).toEqual([["Outside the rounds", "0 of 1 done", ["Faster first load"]]]);
  });

  it("leaves out a dropped thread and a deleted one, and shows a moved one once, where it is now", () => {
    const { answer, facts } = everyState();
    const plan = { ...answer.plan!, threads: answer.plan!.threads.map((t) => (t.id === "b7" ? { ...t, dropped: { by: "master" as const, at: 7 } } : t)) };
    const view = { ...answer.view!, threads: answer.view!.threads.map((t) => (t.id === "a1" ? { ...t, gone: true } : t.id === "b1" ? { ...t, sessionId: "s-again", host: "env_studio" } : t)) };
    const drawn = planView({ ...answer, plan, view }, facts)!;
    expect(drawn.total).toBe(13);
    expect(() => row(drawn, "The trail picker")).toThrow();
    expect(row(drawn, "Offline maps: download")).toMatchObject({ sessionId: "s-again", computer: { name: "Studio Mac" } });
  });

  it("keeps a thread that finished in front of him in its place, and folds it once he comes back", () => {
    const { answer, facts } = everyState();
    const before = planView(answer, facts)!;
    const later = fixtureFacts({ stateOf: (t) => (t.sessionId === "s-b1" ? MARKS.landed : facts.stateOf!(t)) });
    const held = planView(answer, later, new Set(before.liveIds))!;
    expect(titles(held.now[0]!.rows)).toEqual(titles(before.now[0]!.rows));
    expect(row(held, "Offline maps: download").mark?.word).toBe("Landed");
    expect(titles(planView(answer, later)!.now[0]!.rows)).not.toContain("Offline maps: download");
  });

  it("says a model or a computer all of a round shares once, in its heading, and per row where they differ", () => {
    const { answer, facts } = everyState();
    const view = planView(answer, facts)!;
    expect([view.now[0]!.model, view.now[0]!.computer]).toEqual([null, null]);
    expect([view.next[0]!.model, view.next[0]!.computer?.name]).toEqual([FABLE, "The box"]);
    // A plan of one round has no heading to say it in.
    expect(planView(answerOf(oneRoundPlan()), fixtureFacts())!.next[0]!.title).toBe("On your word");
  });

  it("lists a long round still to start by the threads that run the same way", () => {
    const live = largePlan(true);
    const view = planView(answerOf(live), fixtureFacts({ stateOf: liveStates(live) }))!;
    expect(view.next.map((one) => [one.title, one.aside, titles(one.rows)])).toEqual([
      ["Round 2", "On your word", ["implementation ×36", "implementation ×6"]],
      ["Round 3", "When round 2 lands", ["implementation ×12"]],
    ]);
    expect(view.now[0]).toMatchObject({ title: "Round 1", aside: "25 of 32 done" });
  });

  it("keeps a round named later with its note", () => {
    expect(planView(answerOf(openRoundPlan()), fixtureFacts())!.next[1]).toMatchObject({ title: "Round 2", note: "The builds, named after your picks from round 1", rows: [] });
  });

  it("marks what the master added or changed after his word, with the value he saw", () => {
    const { answer, facts } = everyState();
    const plan = { ...answer.plan!, threads: answer.plan!.threads.map((t) => (t.id === "c1" ? { ...t, pick: ASTRA, changed: { by: "master" as const, at: 8, fields: ["pick", "computer", "brief"], was: { pick: OPUS, computer: "mac" } } } : t)) };
    const view = { ...answer.view!, waitLine: { title: "Tell the master to start 1 changed thread" }, threads: answer.view!.threads.map((t) => (t.id === "c1" ? { ...t, state: "changed" as const, notes: ["Your recipe: Fable 5.2 High 1M."] } : t)) };
    const drawn = planView({ ...answer, plan, view }, facts)!;
    expect(row(drawn, "Speed pass on the site")).toMatchObject({ mark: { word: "Needs you" }, asks: [expect.stringMatching(/^Changed: model was Opus 5\.5 High.*, computer was a Mac, its brief$/), "Your recipe: Fable 5.2 High 1M."] });
    expect(drawn.live).toMatchObject({ mark: { word: "Needs you" }, about: "Tell the master to start 1 changed thread" });
    expect(changedWords(planThread("x", "r1", "X", "implementation"), facts)).toEqual(["since you said go"]);
  });

  it("reads an older host's answer: its own word for a thread that began, and no thread it does not name", () => {
    const live = largePlan(true);
    const view = planView({ plan: live, view: { ...readAlone(live, {}), threads: readAlone(live, {}).threads.map((t, i) => (i === 0 ? { ...t, state: "landed" as const } : t)) } }, fixtureFacts())!;
    expect(view.now[0]!.done.map((r) => r.mark?.word)).toEqual(["Landed"]);
    expect(row(view, "The elevation chart").mark?.word).toBe("Working");
  });
});

describe("the line's one fact", () => {
  const at = (marks: Record<string, (typeof MARKS)[keyof typeof MARKS]>) =>
    planView({ plan: null, joined: Object.keys(marks).map((id) => joinedThread(id, null, id)) }, fixtureFacts({ stateOf: ({ sessionId }) => marks[sessionId.slice(2)]! }))!.live;

  it("is what needs him, else what stopped, else what works, with the count of the others", () => {
    expect(at({ A: MARKS.working, B: MARKS.busy, C: MARKS.done })).toMatchObject({ mark: { word: "Working" }, about: "A", more: 1 });
    expect(at({ A: MARKS.working, B: MARKS.failed })).toMatchObject({ mark: { word: "Failed" }, about: "B", more: 0 });
    expect(at({ A: MARKS.failed, B: MARKS.needs })).toMatchObject({ mark: { word: "Needs you" }, about: "B" });
    expect(at({ A: MARKS.queued })).toMatchObject({ mark: { word: "Queued" }, about: "A" });
    expect(at({ A: MARKS.landed })).toBeNull();
  });

  it("is what is next once nothing runs, and what waits for his word before all", () => {
    const { answer, facts } = everyState();
    const over = planView({ ...answer, joined: [], plan: { ...answer.plan!, threads: answer.plan!.threads.filter((t) => !["b8", "b9"].includes(t.id)) } }, fixtureFacts({ stateOf: () => MARKS.unlanded }))!;
    expect(over.live).toMatchObject({ mark: { word: "Waiting" }, about: "Round 3: Last pass starts when round 2 lands" });
    const waits = planView({ ...answer, view: { ...answer.view!, waitLine: { title: "Tell the master to start round 3" } } }, facts)!;
    expect(waits.live).toMatchObject({ mark: { word: "Needs you" }, about: "Tell the master to start round 3" });
  });
});

describe("the words", () => {
  it("say when a round starts, and name the few threads that alone hold it", () => {
    expect(startsWords("rest", 0)).toBe("Starting");
    expect(startsWords("rest", 0, { asks: true })).toBe("On your word");
    expect(startsWords("rest", 0, { above: true })).toBe("With the batch above");
    expect(startsWords("press", 1)).toBe("On your word");
    expect(startsWords("rest", 1, { held: true })).toBe("On hold");
    expect(startsWords("rest", 1)).toBe("When round 1 is done");
    expect(startsWords("landed", 1)).toBe("When round 1 lands");
    expect(startsWords("landed", 1, { on: ["The parser"] })).toBe("When The parser lands");
    expect(startsWords("rest", 2, { on: ["A", "B"] })).toBe("When A and B are done");
    expect(startsWords("rest", 2, { on: ["A", "B", "C"] })).toBe("When round 2 is done");
  });

  it("name one, two or many", () => {
    expect([namesWord([]), namesWord(["A"]), namesWord(["A", "B"]), namesWord(["A", "B", "C"])]).toEqual(["", "A", "A and B", "A and 2 more"]);
    expect(afterWords([])).toBeNull();
    expect(afterWords(["A"])).toBe("after A");
    const past = (names: (string | null)[]) => pastWords(names.map((title, i) => ({ id: title ? `r${i}` : "outside", title }) as unknown as Section));
    expect([past(["Round 1: Looks"]), past(["Round 1", "Round 2: Builds"]), past(["Round 1", "Round 2", "Round 3"]), past([null])]).toEqual(["Round 1", "Rounds 1 and 2", "3 rounds", "Finished"]);
  });

  it("name a review only where the thread asked for one", () => {
    expect(reviewAsked({ mode: "rules", opus: 9 })).toBeNull();
    expect(reviewAsked({ mode: "none" })).toBeNull();
    expect(reviewAsked({ mode: "own", recipe: "council" })).toBe("Council review");
    expect(reviewAsked({ mode: "own", opus: 9, sol: 8.5 })).toBe("review by Opus 9 and Sol 8.5");
  });
});
