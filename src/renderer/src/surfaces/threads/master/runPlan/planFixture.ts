import type { RolePick } from "@server/shared/standingRules";
import type { ThreadType } from "../../../../lib/tcserver/types";
import { readAlone, type Computer, type PlanFacts, type RowMark, type Stands } from "./planModel";
import type { HostThread, JoinedView, PlanAnswer, PlanRound, PlanThread, RunPlan } from "./planWire";

/**
 * Made-up plans for the card's tests and preview pages: a 3-thread plan, an 86-thread plan in three rounds (the size
 * of a long batch), the same plan a while after it began, a one-round plan, a plan with a thread in every state and a
 * master that filed none. No name is his.
 */

export const FABLE: RolePick = { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true };
export const OPUS: RolePick = { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: true };
export const ASTRA: RolePick = { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" };

const COMPUTERS: Record<string, Computer> = {
  "": { key: "box", name: "The box", glyph: "server" },
  box: { key: "box", name: "The box", glyph: "server" },
  any: { key: "any", name: "Docket picks", glyph: null },
  mac: { key: "mac", name: "A Mac", glyph: "mac" },
  env_studio: { key: "env_studio", name: "Studio Mac", glyph: "mac" },
};

export function fixtureFacts(over: Partial<PlanFacts> = {}): PlanFacts {
  return {
    recipe: { planner: FABLE, implementer: FABLE, prototype: FABLE, research: OPUS },
    computerOf: (computer) => COMPUTERS[computer ?? ""] ?? { key: computer ?? "", name: "Another computer", glyph: null },
    ...over,
  };
}

let seq = 0;
/** A planned thread as the master's tool leaves it: its brief the host's copy, nothing approved, nothing run. */
export const planThread = (id: string, round: string, title: string, threadType: ThreadType, rest: Partial<PlanThread> = {}): PlanThread => ({
  id,
  round,
  title,
  threadType,
  brief: { sha: `sha-${id}`, chars: 1200, by: "master" },
  by: "master",
  at: 1,
  runs: [],
  ...rest,
});
const thread = (round: string, title: string, threadType: ThreadType, rest: Partial<PlanThread> = {}): PlanThread => planThread(`t${++seq}`, round, title, threadType, rest);
const many = (round: string, titles: readonly string[], threadType: ThreadType, rest: Partial<PlanThread> = {}): PlanThread[] => titles.map((title) => thread(round, title, threadType, rest));

const NONE = { review: { mode: "none" as const } };
const COUNCIL = { review: { mode: "own" as const, recipe: "council" } };

export function smallPlan(): RunPlan {
  seq = 0;
  const rounds: PlanRound[] = [
    { id: "r1", begins: "landed" },
    { id: "r2", begins: "press" },
  ];
  return {
    masterId: "m1",
    rev: 4,
    seq: 4,
    rounds,
    threads: [thread("r1", "The trail picker", "prototype", NONE), thread("r1", "How other guides sell maps", "research", NONE), thread("r2", "The trail picker", "implementation")],
  };
}

const LOOKS = ["The trail picker", "The elevation chart", "The offline map page", "The packing list", "The photo strip", "The season calendar", "The hut booking card", "The weather line", "The route compare view", "The cover page"];
const RESEARCH = ["How other guides sell maps", "What hikers search for", "Which map tiles we may print"];
const PLANS = ["Offline maps", "Trail ratings", "The print edition", "Hut bookings", "Photo credits", "Search across trails", "Translations", "The season pass", "Accounts and sign in"];
const FIRST_BUILDS = ["Faster first load", "Map tiles cache", "Photo resize on upload", "Fix the ferry times", "Trail data import", "Sign in on the phone", "Error pages", "The share link", "Backup of the trail notes", "The search index"];
const SCREEN_BUILDS = [...LOOKS, "Photo credits page", "Search: the box", "Search: results", "Search: filters", "Season pass: the card", "Accounts: the profile", "Trail notes editor", "The safety page"];
const PLAIN_BUILDS = [
  "Offline maps: download",
  "Offline maps: storage",
  "Offline maps: updates",
  "Trail ratings: the form",
  "Trail ratings: the sums",
  "Print edition: page layout",
  "Print edition: the index",
  "Print edition: map plates",
  "Hut bookings: calendar",
  "Hut bookings: payment",
  "Hut bookings: mail",
  "Translations: French",
  "Translations: German",
  "Translations: the switch",
  "Season pass: checkout",
  "Accounts: sign up",
  "Accounts: reset a password",
  "Trail closures feed",
];
const MAC_BUILDS = ["Phone app: the map", "Phone app: offline", "Phone app: the camera", "Phone app: sign in", "Phone app: alerts", "Phone app: the widget"];
const LAST_BUILDS = ["Print edition: proof pass", "Translations: check every page", "Speed pass on the phone", "Speed pass on the site", "The launch page", "Store listing", "Press kit", "Help pages", "What's new page", "Clean up old trails", "Final photo pass", "The welcome mail"];

/** The states a thread that began can stand in, as the board says them (rowState.ts). */
export const MARKS = {
  working: { state: "working", word: "Working" },
  busy: { state: "watching", word: "Working" },
  needs: { state: "waiting", word: "Needs you" },
  failed: { state: "failed", word: "Failed" },
  stopped: { state: "stopped", word: "Stopped" },
  queued: { state: "queued", word: "Queued", why: "Waiting for a free slot" },
  away: { state: "queued", word: "Out of reach" },
  done: { state: "done", word: "Done", finished: true },
  unlanded: { state: "done", word: "Not landed", finished: true },
  landed: { state: "done", word: "Landed", finished: true },
} satisfies Record<string, RowMark>;

/** What round one looks like a while after it began: 25 done, 6 at work, 1 needing him. */
const LIVE: RowMark[] = [..."dddddddddddddddddddddllllwwwwwwn"].map((c) => (c === "d" ? MARKS.done : c === "l" ? MARKS.landed : c === "w" ? MARKS.working : MARKS.needs));

/** 86 threads in three rounds: 32, 42 and 12. `live` is the plan a while after Start, round one running. */
export function largePlan(live = false): RunPlan {
  seq = 0;
  const first = [...many("r1", LOOKS, "prototype", NONE), ...many("r1", RESEARCH, "research", NONE), ...many("r1", PLANS, "planning", NONE), ...many("r1", FIRST_BUILDS, "implementation", COUNCIL)];
  const second = [...many("r2", SCREEN_BUILDS, "implementation"), ...many("r2", PLAIN_BUILDS, "implementation", COUNCIL), ...many("r2", MAC_BUILDS, "implementation", { pick: ASTRA, computer: "env_studio" })];
  const byTitle = (title: string): PlanThread => second.find((t) => t.title === title)!;
  byTitle("Offline maps: updates").after = [byTitle("Offline maps: storage").id];
  byTitle("Hut bookings: mail").after = [byTitle("Hut bookings: payment").id, byTitle("Hut bookings: calendar").id];
  const third = many("r3", LAST_BUILDS, "implementation", COUNCIL);
  const threads = [...first, ...second, ...third];
  if (live) {
    for (const t of threads) t.approved = { hash: `h-${t.id}`, at: 1, by: "him" };
    for (const t of first) t.runs = [{ sessionId: `s-${t.id}`, host: "box", at: 2, by: "host" }];
  }
  return {
    masterId: "m1",
    rev: live ? 9 : 7,
    seq: live ? 12 : 7,
    rounds: [
      { id: "r1", begins: "landed", ...(live ? { releasedAt: 2, releasedBy: "him" as const } : {}) },
      { id: "r2", begins: "press" },
      { id: "r3", begins: "landed" },
    ],
    threads,
  };
}

/** The live plan's states by session: round one's 32 threads in the order they were started. */
export function liveStates(plan: RunPlan): (thread: Pick<Stands, "sessionId">) => RowMark | null {
  const states = new Map(plan.threads.filter((t) => t.round === "r1").map((t, i) => [`s-${t.id}`, LIVE[i] ?? MARKS.working]));
  return ({ sessionId }) => states.get(sessionId) ?? null;
}

const ran = (id: string, host = "box"): Pick<PlanThread, "approved" | "runs"> => ({ approved: { hash: `h-${id}`, at: 1, by: "host" }, runs: [{ sessionId: `s-${id}`, host, at: 2, by: "host" }] });
const letGo = (id: string): Pick<PlanThread, "approved"> => ({ approved: { hash: `h-${id}`, at: 1, by: "host" } });

/** A plan with a thread in every state: round one done, round two running, round three waiting, and two its master started itself. */
export function everyState(): { answer: PlanAnswer; facts: PlanFacts } {
  const plan: RunPlan = {
    masterId: "m1",
    rev: 9,
    seq: 30,
    itself: true,
    rounds: [
      { id: "r1", name: "Looks", begins: "rest", releasedAt: 2, releasedBy: "host" },
      { id: "r2", name: "Builds", begins: "rest", releasedAt: 5, releasedBy: "host" },
      { id: "r3", name: "Last pass", begins: "landed" },
    ],
    threads: [
      planThread("a1", "r1", "The trail picker", "prototype", ran("a1")),
      planThread("a2", "r1", "How other guides sell maps", "research", { ...ran("a2"), runs: [{ sessionId: "s-a2", host: "box", at: 2, by: "host", pick: OPUS }] }),
      planThread("b1", "r2", "Offline maps: download", "implementation", ran("b1")),
      planThread("b2", "r2", "Hut bookings: payment", "implementation", ran("b2")),
      planThread("b3", "r2", "Photo resize on upload", "implementation", { ...ran("b3", "env_studio"), pick: ASTRA }),
      planThread("b4", "r2", "Fix the ferry times", "implementation", ran("b4")),
      planThread("b5", "r2", "Trail data import", "implementation", ran("b5")),
      planThread("b6", "r2", "Phone app: the map", "implementation", { ...ran("b6", "env_studio"), pick: ASTRA }),
      planThread("b7", "r2", "Error pages", "implementation", ran("b7")),
      planThread("b8", "r2", "Offline maps: updates", "implementation", { ...letGo("b8"), after: ["b1", "b2"] }),
      planThread("b9", "r2", "Sign in on the phone", "implementation", { ...letGo("b9"), held: { why: "That computer has no Xcode.", at: 6 } }),
      planThread("c1", "r3", "Speed pass on the site", "implementation", letGo("c1")),
      planThread("c2", "r3", "Check every page", "implementation", { ...letGo("c2"), review: { mode: "own", recipe: "council" } }),
    ],
  };
  const marks: Record<string, RowMark> = { a1: MARKS.done, a2: MARKS.done, b1: MARKS.working, b2: MARKS.needs, b3: MARKS.busy, b4: MARKS.failed, b5: MARKS.queued, b6: MARKS.away, b7: MARKS.landed, j1: MARKS.working, j2: MARKS.landed };
  const alone = readAlone(plan, fixtureFacts().recipe);
  const view = {
    ...alone,
    threads: alone.threads.map((t): HostThread => (t.id === "b8" ? { ...t, waits: { after: ["b1", "b2"] } } : t)),
    rounds: alone.rounds.map((r) => (r.id === "r3" ? { ...r, holding: ["b1", "b2", "b3"] } : r)),
  };
  return {
    answer: { plan, view, begins: "now", joined: [joinedThread("j1", "r2", "Search the index again"), joinedThread("j2", "r2", "Ferry times on the cover")], shown: "x" },
    facts: fixtureFacts({ stateOf: ({ sessionId }) => marks[sessionId.replace(/^s-/, "")] ?? null }),
  };
}

export const joinedThread = (id: string, round: string | null, title: string, rest: Partial<JoinedView> = {}): JoinedView => ({ sessionId: `s-${id}`, host: "box", title, threadType: "implementation", pick: FABLE, round, at: 6, status: "running", ...rest });

/** One round, five threads: no round heading. */
export function oneRoundPlan(): RunPlan {
  seq = 0;
  return { masterId: "m1", rev: 1, seq: 1, rounds: [{ id: "r1", begins: "landed" }], threads: [...many("r1", ["Map tiles cache", "Fix the ferry times", "Error pages"], "implementation"), ...many("r1", ["Offline maps", "Trail ratings"], "planning", { ...NONE, thenBuild: true })] };
}

/** Round two is named later: a note and no threads yet. */
export function openRoundPlan(): RunPlan {
  const plan = smallPlan();
  return { ...plan, threads: plan.threads.filter((t) => t.round === "r1"), rounds: [plan.rounds[0]!, { id: "r2", begins: "press", note: "The builds, named after your picks from round 1" }] };
}

export const answerOf = (plan: RunPlan | null, rest: Partial<PlanAnswer> = {}): PlanAnswer => ({ plan, ...rest });
