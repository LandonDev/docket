import { pickLabel, roleOfStart, type RolePick } from "@server/shared/standingRules";
import type { ThreadState } from "../../../../components/ui/status";
import type { ThreadType } from "../../../../lib/tcserver/types";
import type { HostRound, HostThread, HostThreadState, HostView, JoinedView, PlanAnswer, PlanRound, PlanRules, PlanThread, RunPlan } from "./planWire";
import { KIND_ORDER, afterWords, inSentence, kindWord, namesWord, reviewAsked, roundWord, startsWords, type PlanKind } from "./planWords";

/**
 * The run plan as the card draws it: what runs now, what comes next and what it waits for, and the rounds that are
 * done. Pure: the card, its one line and the tests read the same rows.
 *
 * A thread that began says the state the board says for it (`PlanFacts.stateOf`, rowState.ts): the card has no word of
 * its own for one. A thread still to start says what the host's plan says of it. Threads of the batch the plan does
 * not name (`PlanAnswer.joined`) stand in the round that ran as they started, or in a plain group after the rounds.
 */

/** A round still to start with more threads than this lists them by group. */
export const GROUPED_OVER = 8;

/** A computer as a row names it: its name, and the kind of machine for its glyph (none where Docket picks). */
export type Computer = { key: string; name: string; glyph: "mac" | "pc" | "server" | null };

/** A state as the board draws it, and whether the thread is at rest there (its Finished group). */
export type RowMark = { state: ThreadState; word: string; why?: string; finished?: boolean };

/** A session as the host last said it stood, for a window that holds no row of it. */
export type Stands = Pick<JoinedView, "sessionId" | "host" | "title" | "threadType" | "status" | "landed" | "stale" | "archived">;

/** What the card reads beside the plan itself. */
export type PlanFacts = PlanRules & {
  /** A plan thread's `computer` as a name: absent is the master's own, "any" Docket's pick. `placed`: a build with
   *  nothing named, which the app places by load while his Balance setting is on. */
  computerOf: (computer: string | undefined, placed?: boolean) => Computer;
  /** Where a thread that began stands, as the board has it; null where neither this window nor the host can say. */
  stateOf?: (thread: Stands) => RowMark | null;
};

/** One thread's row: every value the card shows, each its own field. */
export type ThreadRow = {
  id: string;
  title: string;
  kind: PlanKind;
  type: ThreadType;
  /** Its state; null for one still to start with nothing of its own to say (its round says when). */
  mark: RowMark | null;
  begun: boolean;
  /** What follows the name in a quieter ink: "after Offline maps: storage", why it could not start. */
  notes: string[];
  /** Under the name, while the plan waits for his word: what the master changed, and where it differs from his ways. */
  asks: string[];
  /** The model it runs on: its own, else its role's recipe row; null where neither names one. */
  model: RolePick | null;
  computer: Computer;
  /** The session that ran it, or null: then a press reads its brief. */
  sessionId: string | null;
};

export type GroupRow = { key: string; kind: PlanKind; type: ThreadType; model: RolePick | null; computer: Computer; threads: ThreadRow[] };

/** One line of a round: a thread, or a group of threads that run the same way. */
export type PlanRow = { is: "thread"; thread: ThreadRow; key: string } | { is: "group"; group: GroupRow; key: string };

/** A round, or the plain group of the threads outside every round. */
export type Section = {
  id: string;
  /** "Round 2: Screens"; in a plan of one round, when it starts, and null once it runs. */
  title: string | null;
  note: string | null;
  /** On the heading's right edge: "3 of 8 done" while it runs, when it starts before that. */
  aside: string | null;
  /** The model and the computer every thread of it shares, said once by the heading; null where they differ. */
  model: RolePick | null;
  computer: Computer | null;
  rows: PlanRow[];
  /** While it runs, its threads that were done before the card opened: one line, folded. */
  done: ThreadRow[];
};

export type PlanCardView = {
  now: Section[];
  next: Section[];
  /** The rounds that are done, folded into one line. */
  past: Section[];
  total: number;
  done: number;
  /** The one fact of the folded line: what needs him, else what runs, else what is next. */
  live: { mark: RowMark; about: string; more: number } | null;
  /** What waits for him, in the host's words. */
  waitLine: string | null;
  note: string | null;
  /** The plan's "If a model is out, use …". */
  ifLimited: RolePick | null;
  /** Threads that began and are not finished, by id: what stays in its place while the card is open. */
  liveIds: string[];
};

const kindOf = (thread: Pick<PlanThread, "master" | "threadType">): PlanKind => (thread.master ? "master" : thread.threadType);
export const pickKey = (pick: RolePick | null): string => (pick ? [pick.provider ?? "", pick.model, pick.reasoning ?? "", pick.context1m ? "1m" : ""].join("/") : "");

/** The host's reading from the document alone, for a host that sent none: a thread that ran counts as running. */
export function readAlone(plan: RunPlan, recipe: PlanRules["recipe"]): HostView {
  const threads = plan.threads.map((thread): HostThread => {
    const role = roleOfStart(thread.threadType, thread.role);
    const run = thread.runs?.at(-1) ?? thread.starting;
    const state: HostThreadState = thread.dropped ? "dropped" : thread.runs?.length ? "running" : thread.starting ? "starting" : thread.held ? "held" : thread.approved ? "waiting" : "proposed";
    return {
      id: thread.id,
      state,
      pick: thread.runs?.at(-1)?.pick ?? thread.pick ?? (role ? (recipe[role] ?? null) : null),
      ownPick: !!thread.pick,
      review: thread.review ?? { mode: "rules" },
      ...(run ? { sessionId: run.sessionId, host: run.host } : {}),
    };
  });
  const waits = (roundId: string): number => plan.threads.filter((thread, at) => thread.round === roundId && threads[at]!.state === "proposed").length;
  const rounds = plan.rounds.map((round, at): HostRound => ({ id: round.id, state: round.releasedAt != null ? "released" : round.holdAt != null ? "paused" : at > 0 && round.begins === "press" ? "press" : "held", holding: [], toApprove: waits(round.id) }));
  const begun = threads.some((thread) => thread.state !== "proposed" && thread.state !== "dropped");
  return { state: begun ? "started" : "proposed", threads, rounds, toApprove: rounds.reduce((n, round) => n + round.toApprove, 0), held: threads.filter((thread) => thread.state === "held").length };
}

/**
 * Whether the app places this plan thread by load (apptools.ts `placeBatchStart`, read there for a start): a build
 * or research with no computer and no need named and nothing only the master's computer has. The card then names no computer for
 * it, since which one is Docket's pick at the start.
 */
export function placedByLoad(thread: PlanThread): boolean {
  return (
    (thread.threadType === "implementation" || thread.threadType === "research") &&
    !thread.computer &&
    !thread.needs?.length &&
    !thread.master &&
    thread.role !== "computer" &&
    !thread.workspaceId &&
    thread.linkedTask === undefined &&
    !thread.planPath &&
    !thread.seedThreadIds?.length
  );
}

/** What the host's own word for a thread that began means, where nothing says its state more closely (an older host). */
const HOST_MARK: Partial<Record<HostThreadState, RowMark>> = {
  queued: { state: "queued", word: "Queued" },
  running: { state: "working", word: "Working" },
  rest: { state: "done", word: "Done", finished: true },
  landed: { state: "done", word: "Landed", finished: true },
};

/** Every thread of an answer that began, as the host last said it stood: what a window reads the board's states for. */
export function standsOf(answer: PlanAnswer | null): Stands[] {
  if (!answer) return [];
  const host = new Map(answer.view?.threads.map((thread) => [thread.id, thread]));
  const planned = (answer.plan?.threads ?? []).flatMap((thread): Stands[] => {
    const run = thread.runs?.at(-1);
    const seen = host.get(thread.id);
    return run ? [{ sessionId: seen?.sessionId ?? run.sessionId, host: seen?.host ?? run.host, title: seen?.title ?? thread.title, threadType: thread.threadType, status: seen?.status, landed: seen?.landed, stale: seen?.stale, archived: seen?.archived }] : [];
  });
  return [...planned, ...(answer.joined ?? [])];
}

/** A thread still to start, as its row says it: only what its round's heading does not. */
function waitingMark(thread: PlanThread, host: HostThread | undefined, roundRuns: boolean, whole: boolean): RowMark | null {
  const state = host?.state ?? "proposed";
  if (state === "starting" || state === "due") return { state: "working", word: "Starting" };
  if (state === "held") return { state: "failed", word: "Could not start" };
  if (thread.holdAt) return { state: "paused", word: "On hold" };
  if ((state === "proposed" || state === "changed") && !whole) return { state: "waiting", word: "Needs you" };
  return roundRuns ? { state: "queued", word: "Waiting" } : null;
}

function threadRow(thread: PlanThread, host: HostThread | undefined, byId: ReadonlyMap<string, PlanThread>, facts: PlanFacts, at: { roundRuns: boolean; whole: boolean }): ThreadRow {
  const run = thread.runs?.at(-1);
  const sessionId = run ? (host?.sessionId ?? run.sessionId) : null;
  const on = run ? (host?.host ?? run.host) : undefined;
  const mark = run
    ? (facts.stateOf?.({ sessionId: sessionId!, host: on!, title: thread.title, threadType: thread.threadType, status: host?.status, landed: host?.landed, stale: host?.stale, archived: host?.archived }) ?? HOST_MARK[host?.state ?? "running"] ?? HOST_MARK.running!)
    : waitingMark(thread, host, at.roundRuns, at.whole);
  // What it still waits for, by the host; before the host can say (a round not begun), what the plan names.
  const waits = run ? [] : (host?.waits?.after ?? thread.after ?? []).flatMap((id) => { const other = byId.get(id); return other && !other.dropped ? [other.title] : []; });
  const after = afterWords(waits);
  const review = reviewAsked(host?.review ?? thread.review);
  const forHim = host?.state === "proposed" || host?.state === "changed";
  return {
    id: thread.id,
    title: host?.title ?? thread.title,
    kind: kindOf(thread),
    type: thread.threadType,
    mark,
    begun: !!run,
    notes: [
      ...(run && mark?.why ? [mark.why] : []),
      ...(!run && thread.held ? [thread.held.why] : []),
      ...(after ? [after] : []),
      ...(!run && !after && host?.waits?.atOnce ? ["for a free place"] : []),
      ...(!run && thread.thenBuild ? ["then its build"] : []),
      ...(!run && review ? [review] : []),
    ],
    asks: forHim ? [...(host?.state === "changed" ? [`Changed: ${changedWords(thread, facts).join(", ")}`] : []), ...(host?.notes ?? [])] : [],
    model: host?.pick ?? null,
    // Where it runs is known once it has run; "Docket picks" is said only of a build still to start.
    computer: on ? facts.computerOf(on) : facts.computerOf(thread.computer, placedByLoad(thread)),
    sessionId,
  };
}

const joinedRow = (thread: JoinedView, facts: PlanFacts): ThreadRow => {
  const mark = facts.stateOf?.(thread) ?? (thread.landed ? HOST_MARK.landed! : HOST_MARK.running!);
  return { id: `s:${thread.sessionId}`, title: thread.title, kind: kindOf(thread), type: thread.threadType, mark, begun: true, notes: mark.why ? [mark.why] : [], asks: [], model: thread.pick, computer: facts.computerOf(thread.host), sessionId: thread.sessionId };
};

/** What a master's change moved on a thread he had said go to, each with the value he saw, in words. */
export function changedWords(thread: PlanThread, facts: PlanFacts): string[] {
  const mark = thread.changed;
  if (!mark) return ["since you said go"];
  const was = mark.was as Record<string, unknown>;
  return mark.fields.map((field) => {
    const old = was[field];
    switch (field) {
      case "pick":
        return old ? `model was ${pickLabel(old as RolePick)}` : "model was the recipe's";
      case "review":
        return "its review";
      case "computer":
        // As he saw it: a build with no computer named then was Docket's to place.
        return `computer was ${inSentence(facts.computerOf((old ?? undefined) as string | undefined, placedByLoad({ ...thread, computer: (old ?? undefined) as string | undefined })).name)}`;
      case "title":
        return typeof old === "string" ? `was "${old}"` : "renamed";
      case "threadType":
        return typeof old === "string" ? `was a ${kindWord(old as PlanKind).toLowerCase()}` : "its kind";
      case "brief":
        return "its brief";
      case "round":
        return "its round";
      case "after":
        return "what it waits for";
      default:
        return field;
    }
  });
}

/** A long round still to start by the threads that run the same way, in the order of kinds; one alone stays a thread. */
export function rowsOf(sectionId: string, threads: readonly ThreadRow[], grouped: boolean): PlanRow[] {
  if (!grouped || threads.length <= GROUPED_OVER) return threads.map((thread) => ({ is: "thread", thread, key: thread.id }));
  const groups = new Map<string, GroupRow>();
  for (const kind of KIND_ORDER) {
    for (const thread of threads) {
      if (thread.kind !== kind) continue;
      const key = [sectionId, kind, pickKey(thread.model), thread.computer.key].join("|");
      const group = groups.get(key) ?? { key, kind, type: thread.type, model: thread.model, computer: thread.computer, threads: [] };
      group.threads.push(thread);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map((group) => (group.threads.length === 1 ? { is: "thread", thread: group.threads[0]!, key: group.threads[0]!.id } : { is: "group", group, key: group.key }));
}

const finished = (row: ThreadRow): boolean => !!row.mark?.finished;

/** What every one of `rows` shares, or null: said once by the heading, and by no row then. */
function shared<T>(rows: readonly ThreadRow[], of: (row: ThreadRow) => T, key: (value: T) => string): T | null {
  const first = rows[0];
  return first && rows.length > 1 && rows.every((row) => key(of(row)) === key(of(first))) ? of(first) : null;
}

function section(id: string, title: string | null, rows: readonly ThreadRow[], at: { note?: string | null; aside: string | null; phase: "now" | "next" | "past"; kept: ReadonlySet<string> }): Section {
  // While it runs, what is done folds; a thread that finished in front of him keeps its place until he comes back.
  const done = at.phase === "now" ? rows.filter((row) => finished(row) && !at.kept.has(row.id)) : [];
  const drawn = done.length ? rows.filter((row) => !done.includes(row)) : rows;
  return {
    id,
    title,
    note: at.note ?? null,
    aside: at.aside,
    model: title ? shared(rows, (row) => row.model, pickKey) : null,
    computer: title ? shared(rows, (row) => row.computer, (computer) => computer.key) : null,
    rows: rowsOf(id, drawn, at.phase === "next"),
    done,
  };
}

/** What needs him first, then what stopped, then what works, then what waits. */
const LIVE_ORDER: readonly ThreadState[] = ["waiting", "failed", "stopped", "paused", "working", "watching", "queued"];

function liveFact(rows: readonly ThreadRow[], waitLine: string | null, next: Section | undefined): PlanCardView["live"] {
  if (waitLine) return { mark: { state: "waiting", word: "Needs you" }, about: waitLine, more: 0 };
  // A thread at its own work that only says so with a quieter glyph (it runs a command) works, as the board has it.
  const stateOf = (row: ThreadRow): ThreadState | null => (row.mark && !finished(row) ? (row.mark.state === "watching" ? "working" : row.mark.state) : null);
  for (const state of LIVE_ORDER) {
    const of = rows.filter((row) => stateOf(row) === state);
    if (of.length) return { mark: { state, word: of[0]!.mark!.word }, about: of[0]!.title, more: of.length - 1 };
  }
  return next ? { mark: { state: "queued", word: "Waiting" }, about: next.aside ? `${next.title} starts ${inSentence(next.aside)}` : `Starts ${inSentence(next.title ?? "")}`, more: 0 } : null;
}

const NONE: ReadonlySet<string> = new Set();

/** The card's view of one answer of the host; null with no plan and no thread in the batch. `kept`: the threads that keep their place though they are done (`liveIds` seen since the card opened). */
export function planView(answer: PlanAnswer | null | undefined, facts: PlanFacts, kept: ReadonlySet<string> = NONE): PlanCardView | null {
  if (!answer) return null;
  const { plan } = answer;
  const joined = answer.joined ?? [];
  const host = plan ? (answer.view ?? readAlone(plan, facts.recipe)) : null;
  const hostThread = new Map(host?.threads.map((thread) => [thread.id, thread]));
  const hostRound = new Map(host?.rounds.map((round) => [round.id, round]));
  const threads = (plan?.threads ?? []).filter((thread) => !thread.dropped && !hostThread.get(thread.id)?.gone);
  if (!threads.length && !joined.length) return null;
  const byId = new Map(plan?.threads.map((thread) => [thread.id, thread]));
  const rounds = plan?.rounds ?? [];
  const runs = (id: string): boolean => hostRound.get(id)?.state === "released";
  const whole = !threads.some((thread) => !!thread.approved || !!thread.runs?.length || !!thread.starting);
  const above = !!plan?.itself && answer.begins === "starter" && whole;
  const asks = whole && !above;
  const now: Section[] = [];
  const next: Section[] = [];
  const past: Section[] = [];
  const all: ThreadRow[] = [];
  const outside = joined.filter((thread) => !thread.round || !rounds.some((round) => round.id === thread.round)).map((thread) => joinedRow(thread, facts));
  const headed = rounds.length > 1 || (outside.length > 0 && threads.length > 0);

  const place = (round: PlanRound, index: number): void => {
    const roundRuns = runs(round.id);
    const rows = [
      ...threads.filter((thread) => thread.round === round.id).map((thread) => threadRow(thread, hostThread.get(thread.id), byId, facts, { roundRuns, whole })),
      ...joined.filter((thread) => thread.round === round.id).map((thread) => joinedRow(thread, facts)),
    ];
    all.push(...rows);
    const name = round.name?.trim();
    const title = headed ? (name ? `${roundWord(index)}: ${name}` : roundWord(index)) : null;
    // A thread started here before the round's turn runs now, whatever its round waits for.
    const running = roundRuns || rows.some((row) => row.begun && !finished(row));
    if (running && rows.length) {
      const open = rows.some((row) => !finished(row) || kept.has(row.id));
      const done = rows.filter(finished).length;
      (open ? now : past).push(section(round.id, title, rows, { aside: headed ? `${done} of ${rows.length} done` : null, phase: open ? "now" : "past", kept }));
    } else if (!roundRuns && (rows.length || round.note?.trim())) {
      const hold = hostRound.get(round.id);
      const before = index > 0 && runs(rounds[index - 1]!.id);
      // The few that alone hold it, once others of the round before are done; else the round itself is what it waits for.
      const holding = hold?.holding ?? [];
      const on = before && holding.length < threads.filter((thread) => thread.round === rounds[index - 1]!.id).length ? holding.flatMap((id) => (byId.get(id) ? [byId.get(id)!.title] : [])) : [];
      const starts = startsWords(round.begins, index, { above, asks: asks || !!host?.waitLine, held: hold?.state === "paused", on });
      // A plan of one round has no round to name: when it starts is its heading.
      next.push(section(round.id, title ?? starts, rows, { note: rows.length ? null : (round.note?.trim() ?? null), aside: title ? starts : null, phase: "next", kept }));
    }
  };
  rounds.forEach(place);
  if (outside.length) {
    all.push(...outside);
    const open = outside.some((row) => !finished(row) || kept.has(row.id));
    const done = outside.filter(finished).length;
    (open ? now : past).push(section("outside", headed ? "Outside the rounds" : null, outside, { aside: headed ? `${done} of ${outside.length} done` : null, phase: open ? "now" : "past", kept }));
  }
  const waitLine = host?.waitLine?.title ?? null;
  return {
    now,
    next,
    past,
    total: all.length,
    done: all.filter(finished).length,
    live: liveFact(all, waitLine, next[0]),
    waitLine,
    note: plan?.note?.trim() || null,
    ifLimited: plan?.ifLimited ?? null,
    liveIds: all.filter((row) => row.begun && !finished(row)).map((row) => row.id),
  };
}

/** The folded rounds as one line's words: "Rounds 1 and 2", "3 rounds", or what is outside them. */
export function pastWords(past: readonly Section[]): string {
  const rounds = past.filter((one) => one.id !== "outside" && one.title);
  if (!rounds.length) return "Finished";
  const names = rounds.map((one) => one.title!.replace(/:.*$/, ""));
  return names.length === 1 ? names[0]! : names.length === 2 ? `Rounds ${namesWord(names.map((name) => name.replace(/^Round /, "")))}` : `${names.length} rounds`;
}
