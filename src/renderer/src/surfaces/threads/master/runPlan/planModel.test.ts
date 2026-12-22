import { describe, expect, it } from "vitest";
import { ASTRA, FABLE, OPUS, answerOf, fixtureFacts, largePlan, liveStates, oneRoundPlan, openRoundPlan, planThread, smallPlan } from "./planFixture";
import { GROUPED_OVER, liveOf, planView, readAlone, shownRows, type PlanRow } from "./planModel";
import { afterWords, inSentence, reviewInSentence, reviewWords, startsWords } from "./planWords";

const view = (...args: Parameters<typeof planView>) => planView(...args)!;
const names = (rows: readonly PlanRow[]): string[] => rows.map((row) => (row.is === "group" ? `${row.group.kind} ${row.group.threads.length}` : row.thread.title));

describe("planView", () => {
  it("is null while no plan is proposed", () => {
    expect(planView(answerOf(null), fixtureFacts())).toBeNull();
    expect(planView(null, fixtureFacts())).toBeNull();
  });

  it("lists a 3-thread plan thread by thread under two headed rounds", () => {
    const v = view(answerOf(smallPlan()), fixtureFacts());
    expect(v.facts).toEqual(["3 threads", "2 rounds"]);
    expect(v.headed).toBe(true);
    expect(v.rounds.map((r) => [r.title, r.count, r.starts])).toEqual([
      ["Round 1", "2 threads", "With Start"],
      ["Round 2", "1 thread", "On your word"],
    ]);
    expect(names(v.rounds[0]!.rows)).toEqual(["The trail picker", "How other guides sell maps"]);
    expect(v.rounds[0]!.kinds).toEqual(["1 look", "1 research"]);
  });

  it("reads a thread's model from its role's recipe row, its review from the batch's bar, its computer from the master", () => {
    const v = view(answerOf(smallPlan()), fixtureFacts());
    const [look, research] = v.rounds[0]!.rows.map((row) => (row.is === "thread" ? row.thread : null));
    const build = v.rounds[1]!.rows[0]!;
    expect(look?.model).toEqual(FABLE);
    expect(research?.model).toEqual(OPUS);
    expect(look?.review).toBe("No review");
    expect(build.is === "thread" && build.thread.review).toBe("Opus at 9");
    expect(look?.computer.name).toBe("The box");
  });

  it("folds the 86-thread plan into group rows: eleven rows, groups shut", () => {
    const v = view(answerOf(largePlan()), fixtureFacts());
    expect(v.facts).toEqual(["86 threads", "3 rounds"]);
    expect(v.rounds.map((r) => r.threads)).toEqual([32, 42, 12]);
    expect(names(v.rounds[0]!.rows)).toEqual(["prototype 10", "research 3", "planning 9", "implementation 10"]);
    expect(names(v.rounds[1]!.rows)).toEqual(["implementation 18", "implementation 18", "implementation 6"]);
    expect(names(v.rounds[2]!.rows)).toEqual(["implementation 12"]);
    // Three round headings and the eight groups under them.
    expect(v.rounds.reduce((n, r) => n + 1 + shownRows(r, new Set()), 0)).toBe(11);
    expect(v.rounds[0]!.kinds).toEqual(["10 looks", "3 research", "9 plans", "10 builds"]);
  });

  it("groups by how threads run: a group shares its model, review and computer", () => {
    const v = view(answerOf(largePlan()), fixtureFacts());
    const groups = v.rounds[1]!.rows.flatMap((row) => (row.is === "group" ? [row.group] : []));
    expect(groups.map((g) => [g.model, g.review, g.computer.name])).toEqual([
      [FABLE, "Opus at 9", "The box"],
      [FABLE, "Council", "The box"],
      [ASTRA, "Opus at 9", "Studio Mac"],
    ]);
    for (const g of groups) for (const t of g.threads) expect([t.model, t.review, t.computer.key]).toEqual([g.model, g.review, g.computer.key]);
  });

  it("opens a group to its threads and says what one waits for after its name", () => {
    const v = view(answerOf(largePlan()), fixtureFacts());
    const council = v.rounds[1]!.rows[1]!;
    expect(shownRows(v.rounds[1]!, new Set([council.key]))).toBe(3 + 18);
    const threads = council.is === "group" ? council.group.threads : [];
    expect(threads.find((t) => t.title === "Offline maps: updates")?.notes).toEqual(["after Offline maps: storage"]);
    expect(threads.find((t) => t.title === "Hut bookings: mail")?.notes).toEqual(["after Hut bookings: payment and 1 more"]);
  });

  it("keeps a thread that runs its own way out of the groups", () => {
    const plan = largePlan();
    plan.threads.find((t) => t.title === "The cover page" && t.round === "r1")!.pick = OPUS;
    const rows = view(answerOf(plan), fixtureFacts()).rounds[0]!.rows;
    expect(names(rows)).toEqual(["prototype 9", "The cover page", "research 3", "planning 9", "implementation 10"]);
  });

  it(`lists a round of ${GROUPED_OVER} threads one by one and groups one more`, () => {
    const plan = oneRoundPlan();
    const extra = (n: number) => Array.from({ length: n }, (_, i) => ({ ...plan.threads[0]!, id: `x${i}`, title: `Extra ${i}` }));
    expect(view(answerOf({ ...plan, threads: [...plan.threads, ...extra(3)] }), fixtureFacts()).rounds[0]!.rows.every((row) => row.is === "thread")).toBe(true);
    expect(names(view(answerOf({ ...plan, threads: [...plan.threads, ...extra(4)] }), fixtureFacts()).rounds[0]!.rows)).toEqual(["planning 2", "implementation 7"]);
  });

  it("draws a one-round plan with no round heading and no count of rounds", () => {
    const v = view(answerOf(oneRoundPlan()), fixtureFacts());
    expect(v.headed).toBe(false);
    expect(v.facts).toEqual(["5 threads"]);
    expect(v.roundOnly).toBeNull();
    const plan = v.rounds[0]!.rows.find((row) => row.is === "thread" && row.thread.kind === "planning");
    expect(plan?.is === "thread" && plan.thread.notes).toEqual(["then its build"]);
  });

  it("keeps an empty round with its note", () => {
    const v = view(answerOf(openRoundPlan()), fixtureFacts());
    expect(v.rounds[1]).toMatchObject({ count: "0 threads", rows: [], note: "The builds, named after your picks from round 1", starts: "On your word" });
    // Nothing of round 2 waits, so Start has no "round 1 only" beside it.
    expect(v.roundOnly).toBeNull();
  });

  it("says after its name that the host could not start a thread", () => {
    const plan = smallPlan();
    plan.threads[0]!.held = { why: "the model is gone from the catalog", at: 2 };
    const row = view(answerOf(plan), fixtureFacts()).rounds[0]!.rows[0]!;
    expect(row.is === "thread" && [row.thread.notes, row.thread.held, row.thread.state]).toEqual([["could not start"], "the model is gone from the catalog", "held"]);
  });

  it("leaves a dropped thread out of the rows and the counts", () => {
    const plan = smallPlan();
    plan.threads[1]!.dropped = { by: "him", at: 1 };
    const v = view(answerOf(plan), fixtureFacts());
    expect(v.facts[0]).toBe("2 threads");
    expect(names(v.rounds[0]!.rows)).toEqual(["The trail picker"]);
  });

  it("names the end steps as one sentence, the master's proposed end before the batch's own", () => {
    expect(view(answerOf(smallPlan()), fixtureFacts()).end).toEqual(["Land", "check", "release", "update the box", "publish"]);
    const proposed = { ...smallPlan(), end: { steps: [{ id: "gate", name: "Check", kind: "gate" as const }], by: "master" as const, at: 1 } };
    expect(view(answerOf(proposed), fixtureFacts()).end).toEqual(["Check"]);
  });

  it("passes the host's finish and warnings through", () => {
    const v = view(answerOf(largePlan(), { finish: "about 11:40 PM", warnings: [{ id: "w", title: "Opus 5.5 is at its limit until 7:10 PM", detail: "3 threads in round 1 wait for it." }] }), fixtureFacts());
    expect(v.facts).toEqual(["86 threads", "3 rounds", "done about 11:40 PM"]);
    expect(v.warnings).toHaveLength(1);
  });
});

describe("the press that is next", () => {
  it("is Start for everything, with the first round alone beside it while several rounds wait", () => {
    const v = view(answerOf(largePlan()), fixtureFacts());
    expect(v.press).toEqual({ label: "Start", call: { do: "start", scope: "all" } });
    expect(v.roundOnly).toEqual({ label: "Round 1 only", call: { do: "start", scope: { round: "r1" } } });
  });

  it("after Start is the round that waits on his word, and nothing once none does", () => {
    const plan = largePlan(true);
    const v = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }));
    expect(v.started).toBe(true);
    expect(v.press).toEqual({ label: "Start round 2", call: { do: "release", round: "r2" } });
    expect(v.roundOnly).toBeNull();
    plan.rounds[1]!.releasedAt = 3;
    const later = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }));
    // Round 3 begins by its rule, not his word.
    expect(later.press).toBeNull();
  });

  it("is Start again for threads the master added after Start", () => {
    const plan = largePlan(true);
    plan.threads.push(planThread("new", "r3", "One more page", "implementation"));
    const v = view(answerOf(plan), fixtureFacts());
    // Named by what it starts and scoped to the rows the card lists, never the whole plan.
    expect(v.press).toEqual({ label: "Start 1 added thread", call: { do: "start", scope: { items: ["new"] } } });
    expect(v.roundOnly).toBeNull();
    // The addition sits under its round's heading, one by one, out of the round's groups.
    expect(v.rounds[2]!.waiting.map((row) => row.id)).toEqual(["new"]);
    expect(names(v.rounds[2]!.rows)).not.toContain("One more page");
  });

  it("gives a later round of a started plan his Start now and Hold, Follow its rule once held, and none before Start", () => {
    expect(view(answerOf(largePlan()), fixtureFacts()).rounds.map((r) => [r.release, r.hold])).toEqual([[null, null], [null, null], [null, null]]);
    const plan = largePlan(true);
    const v = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }));
    // Round 2 begins on his word: Start now in its menu too (the foot may be busy with an addition), and no Hold.
    expect([v.rounds[1]!.release, v.rounds[1]!.hold]).toEqual([{ label: "Start now", call: { do: "release", round: "r2" } }, null]);
    expect(v.rounds[2]!.release).toEqual({ label: "Start now", call: { do: "release", round: "r3" } });
    expect(v.rounds[2]!.hold).toEqual({ label: "Hold", call: { do: "hold", round: "r3", on: true } });
    plan.rounds[2]!.holdAt = 4;
    const held = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) })).rounds[2]!;
    expect(held.starts).toBe("On hold");
    expect(held.hold).toEqual({ label: "Follow its rule", call: { do: "hold", round: "r3", on: false } });
    expect(held.release?.label).toBe("Start now");
  });

  it("lists what the master added to a started round under its counts, and says what waits in the host's one line", () => {
    const plan = largePlan(true);
    plan.threads.push(planThread("late", "r1", "One more page", "implementation"));
    const v = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }));
    expect(v.rounds[0]!.waiting.map((row) => row.title)).toEqual(["One more page"]);
    expect(v.waitLine).toBeNull();
    const host = view(answerOf(plan, { view: { state: "running", threads: [{ id: "late", state: "proposed", pick: OPUS, ownPick: true, review: { mode: "none" }, notes: ["Your recipe: Fable 5.2 High 1M."] }], rounds: [{ id: "r1", state: "released", holding: [], toApprove: 1 }], toApprove: 1, held: 0, waitLine: { title: "1 added thread waits for you", detail: "One more page" } } }), fixtureFacts());
    expect(host.waitLine).toBe("1 added thread waits for you");
    expect(host.rounds[0]!.waiting.find((row) => row.id === "late")!.ways).toEqual(["Your recipe: Fable 5.2 High 1M."]);
  });

  it("shows a thread the master changed after Start with the value he approved, and leaves a round of only new threads no Start now", () => {
    const plan = largePlan(true);
    const target = plan.threads.find((t) => t.round === "r3")!;
    target.approved = { hash: "old", at: 2, by: "him" };
    target.changed = { by: "master", at: 5, fields: ["pick", "brief"], was: { pick: FABLE } };
    target.pick = OPUS;
    const alone = readAlone(plan, fixtureFacts().recipe);
    const hostView = { ...alone, threads: alone.threads.map((t) => (t.id === target.id ? { ...t, state: "changed" as const } : t)) };
    const v = view(answerOf(plan, { view: hostView }), fixtureFacts());
    const row = v.rounds[2]!.waiting.find((r) => r.id === target.id)!;
    expect(row.changed).toEqual(["model was Fable 5.2 High 1M", "brief changed"]);
    expect(v.press).toEqual({ label: "Start 1 changed thread", call: { do: "start", scope: { items: [target.id] } } });
    // A round whose every thread waits for him has no approved work: Start now would start nothing.
    const fresh = largePlan(true);
    for (const t of fresh.threads) if (t.round === "r3") delete t.approved;
    const all = readAlone(fresh, fixtureFacts().recipe);
    expect(view(answerOf(fresh, { view: all }), fixtureFacts()).rounds[2]!.release).toBeNull();
  });

  it("carries the plan's fallback model to the card", () => {
    const plan = largePlan();
    expect(view(answerOf(plan), fixtureFacts()).ifLimited).toBeNull();
    plan.ifLimited = OPUS;
    expect(view(answerOf(plan), fixtureFacts()).ifLimited).toEqual(OPUS);
  });

  it("counts a started round's states and says where the plan stands", () => {
    const plan = largePlan(true);
    const v = view(answerOf(plan), fixtureFacts({ stateOf: liveStates(plan) }));
    expect(v.rounds[0]).toMatchObject({ started: true, tally: { needs: 1, failed: 0, working: 6, review: 4, done: 21, total: 32 } });
    expect(v.rounds[1]!.started).toBe(false);
    // The round says its own count over its bar: the head names where the plan is, and the folded line says the whole.
    expect(v.facts).toEqual(["Round 1 of 3"]);
    expect(v.done).toBe("21 of 86 done");
    expect(v.tally).toEqual({ needs: 1, failed: 0, working: 6, review: 4, done: 21, total: 32 });
  });

  it("counts a started thread that failed as failed, never as working, by the window's own rows", () => {
    const plan = largePlan(true);
    const v = view(answerOf(plan), fixtureFacts({ stateOf: (id) => (id === `s-${plan.threads[0]!.id}` ? liveOf("failed") : liveOf("working")) }));
    expect(v.rounds[0]!.tally).toMatchObject({ failed: 1, working: 31, done: 0 });
    expect([liveOf("waiting"), liveOf("watching"), liveOf("queued"), liveOf("idle"), liveOf("stopped")]).toEqual(["needs", "review", "working", "done", "done"]);
  });
});

describe("the words", () => {
  it("says when a round starts", () => {
    expect(startsWords("press", 0)).toBe("With Start");
    expect(startsWords("landed", 1)).toBe("When round 1 is done");
    expect(startsWords("rest", 2)).toBe("When round 2 is done");
    expect(startsWords("press", 2)).toBe("On your word");
  });

  it("says the review a thread gets", () => {
    const bar = { opus: 9, sol: 0, rounds: 10 };
    expect(reviewWords(undefined, bar)).toBe("Opus at 9");
    expect(reviewWords({ mode: "rules" }, { opus: 9, sol: 8, rounds: 3 })).toBe("Opus 9, Sol 8");
    expect(reviewWords({ mode: "rules" }, { opus: 9, sol: 8, rounds: 0 })).toBe("No review");
    expect(reviewWords({ mode: "none" }, bar)).toBe("No review");
    expect(reviewWords({ mode: "own", recipe: "council" }, bar)).toBe("Council");
    expect(reviewWords({ mode: "own", opus: 8.5 }, bar)).toBe("Opus at 8.5");
    expect(reviewWords(undefined, null)).toBe("No review");
    // The host's resolved bar wins over the window's.
    expect(reviewWords({ mode: "rules", opus: 8, sol: 0, rounds: 3 }, bar)).toBe("Opus at 8");
  });

  it("lowers a step's first letter inside the sentence, never an acronym's", () => {
    expect(inSentence("Update the box")).toBe("update the box");
    expect(inSentence("QA pass")).toBe("QA pass");
    expect(inSentence("iOS build")).toBe("iOS build");
  });

  it("writes a review inside a row's sentence as the look does", () => {
    expect(reviewInSentence("No review")).toBe("no review");
    expect(reviewInSentence("Council")).toBe("council");
    expect(reviewInSentence("Opus at 9")).toBe("Opus at 9");
    expect(reviewInSentence("Sol at 8")).toBe("Sol at 8");
  });

  it("says what a thread waits for", () => {
    expect(afterWords([])).toBeNull();
    expect(afterWords(["A"])).toBe("after A");
    expect(afterWords(["A", "B", "C"])).toBe("after A and 2 more");
  });
});

describe("a plan that begins once the batch above it has", () => {
  it("offers no press, not a later round's either, and says what round one waits for", () => {
    // Its second round is on his word.
    const plan = { ...smallPlan(), itself: true as const };
    const above = view(answerOf(plan, { begins: "starter" }), fixtureFacts());
    expect(above).toMatchObject({ above: true, press: null, roundOnly: null, started: false });
    expect(above.rounds.map((round) => round.starts)).toEqual(["When the batch above begins", "On your word"]);
    expect(view(answerOf(plan, { begins: "ask" }), fixtureFacts())).toMatchObject({ above: false, press: { label: "Start" } });
    // One round draws no heading, so its facts say it.
    expect(view(answerOf({ ...oneRoundPlan(), itself: true as const }, { begins: "starter" }), fixtureFacts()).facts.at(-1)).toBe("starts when the batch above begins");
  });
});
