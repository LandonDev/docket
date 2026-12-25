import { pickLabel, roleOfStart, type RolePick } from "@server/shared/standingRules";
import type { ThreadState } from "../../../../components/ui/status";
import type { ThreadType } from "../../../../lib/tcserver/types";
import type { HostRound, HostThread, HostThreadState, HostView, PlanAnswer, PlanRound, PlanRules, PlanThread, PlanWarning, RunPlan, StartScope } from "./planWire";
import { KIND_ORDER, afterWords, count, inSentence, kindCount, kindWord, reviewWords, roundWord, startsWords, type PlanKind } from "./planWords";

/**
 * The run plan as the card draws it (look A, "Table of rounds"): rounds as headed groups, each saying when it
 * starts; a round's threads, or past eight its groups (threads that run the same way: kind, model, review,
 * computer); the end steps; and the one press that is next. Pure: the card and its tests read the same rows.
 *
 * The states are the host's (`PlanAnswer.view`: which threads wait for his press, which rounds are let go, the
 * model each thread resolves to); a host that sends none leaves `readAlone` to read the same from the document.
 *
 * Slice P2 reads. The seams of the later slices are fields here: `warnings` (P5) and `finish` (P5) pass through,
 * a started round's `tally` (P6) is counted from the states the caller hands in, and every value a row shows is a
 * field of its own, so P4's pickers replace the words cell by cell.
 */

/** A round with more threads than this lists them by group. */
export const GROUPED_OVER = 8;

/** A computer as a row names it: its name, and the kind of machine for its glyph (none where Docket picks). */
export type Computer = { key: string; name: string; glyph: "mac" | "pc" | "server" | null };

/** Where a started thread stands, in the card's counts. */
export type LiveState = "needs" | "failed" | "working" | "review" | "done";

/** What the card reads beside the plan itself. */
export type PlanFacts = PlanRules & {
  /** A plan thread's `computer` as a name: absent is the master's own, "any" Docket's pick. */
  /** `placed`: a build with nothing named, which the app places by load while his Balance setting is on. */
  computerOf: (computer: string | undefined, placed?: boolean) => Computer;
  /** Where a thread the plan started stands as this window's rows have it (needing him, in review), by its session;
   *  null for one it does not hold, which then counts by the host's state. */
  stateOf?: (sessionId: string) => LiveState | null;
};

/** One thread's row: every value the table shows, each its own field. */
export type ThreadRow = {
  id: string;
  title: string;
  kind: PlanKind;
  type: ThreadType;
  /** The model it runs on: its own, else its role's recipe row; null where neither names one. */
  model: RolePick | null;
  review: string;
  computer: Computer;
  /** What follows the name in a quieter ink: "after Offline maps: storage", "then its build". */
  notes: string[];
  minutes: number | null;
  state: HostThreadState;
  /** Why the host could not start it, when it could not. */
  held: string | null;
  /** The session the host started for it, once it did. */
  sessionId: string | null;
  /** Where it differs from his ways (his recipe, the High floor, his review bar), in the host's words; empty when it runs his way. */
  ways: string[];
  /** What the master changed since he approved it, each with the value he approved: "model was Fable 5.2 High". */
  changed: string[];
};

export type GroupRow = {
  key: string;
  kind: PlanKind;
  type: ThreadType;
  model: RolePick | null;
  review: string;
  computer: Computer;
  threads: ThreadRow[];
};

/** A round's line of the table: one thread, or a group of threads that run the same way. */
export type PlanRow = { is: "thread"; thread: ThreadRow; key: string } | { is: "group"; group: GroupRow; key: string };

export type Tally = { needs: number; failed: number; working: number; review: number; done: number; total: number };

export type RoundView = {
  id: string;
  index: number;
  /** "Round 2", with the master's own name for it after when it gave one. */
  title: string;
  name: string | null;
  note: string | null;
  /** "42 threads". */
  count: string;
  /** "10 looks", "3 research": the count by kind, in the order of kinds. */
  kinds: string[];
  /** When it starts, while it has not: "With Start", "When round 1 is done", "On your word". */
  starts: string;
  started: boolean;
  /** Its threads' states once it started (slice P6 draws more of it). */
  tally: Tally | null;
  rows: PlanRow[];
  threads: number;
  /** After his first Start, the round's threads that wait for his press (what the master added, or changed since he
   *  approved it), listed one by one under the heading and out of the round's groups and counts. */
  waiting: ThreadRow[];
  /** His presses on a round not yet begun: begin it now, past its rule; hold it, or give it back to its rule. */
  release: Press | null;
  hold: Press | null;
};

/** The press that is next: everything that waits, one round, or a later round let go on his word. */
export type Press = { label: string; call: { do: "start"; scope: StartScope } | { do: "release"; round: string } | { do: "hold"; round: string; on: boolean } };

export type PlanView = {
  rev: number;
  /** One line of facts under the card's name: "86 threads", "3 rounds", then the finish when the host says one. */
  facts: string[];
  /** A one-round plan draws no round heading. */
  headed: boolean;
  rounds: RoundView[];
  /** The end steps as one sentence's parts: "Check", "release", "update the box". */
  end: string[];
  warnings: PlanWarning[];
  /** The foot's one primary press; null when nothing waits for him. */
  press: Press | null;
  /** Beside it, the first round alone, while more than one round waits. */
  roundOnly: Press | null;
  /** Something of the plan has started. */
  started: boolean;
  /** It begins by itself once the batch above its master has: nothing waits for him. */
  above: boolean;
  /** Every started round's states as one count, for the folded line. */
  tally: Tally | null;
  /** "21 of 86 done", once something started: the folded line's, since the open card says it per round. */
  done: string | null;
  note: string | null;
  /** What waits for him, in one plain line (the host's `waitLine`): the folded card says it, and his Needs you too. */
  waitLine: string | null;
  /** The plan's "If a model is out, use …", as he approves it with Start: the model's words, or null when unset. */
  ifLimited: RolePick | null;
};

const kindOf = (thread: PlanThread): PlanKind => (thread.master ? "master" : thread.threadType);

const pickKey = (pick: RolePick | null): string => (pick ? [pick.provider ?? "", pick.model, pick.reasoning ?? "", pick.context1m ? "1m" : ""].join("/") : "");

/** A thread still part of the plan: one he or the master dropped is not drawn. */
const live = (thread: PlanThread): boolean => !thread.dropped;

/** The host's reading from the document alone, for a host that sent none: no session's state is known here, so a thread that ran counts as running. */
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

function threadRow(thread: PlanThread, host: HostThread | undefined, byId: ReadonlyMap<string, PlanThread>, facts: PlanFacts): ThreadRow {
  // Where it runs is known once it has run: a start under way has not been placed yet.
  const ran = thread.runs?.at(-1)?.host;
  const waits = (thread.after ?? []).flatMap((id) => {
    const other = byId.get(id);
    return other && live(other) ? [other.title] : [];
  });
  const after = afterWords(waits);
  return {
    id: thread.id,
    title: thread.title,
    kind: kindOf(thread),
    type: thread.threadType,
    model: host?.pick ?? null,
    review: reviewWords(host?.review ?? thread.review, facts.review),
    // Once it has started it runs somewhere: that computer is named (`here` is the master's own). "Docket picks"
    // is said only of a build still to start.
    computer: ran ? facts.computerOf(ran) : facts.computerOf(thread.computer, placedByLoad(thread)),
    // A start the host could not make says so after the name; its reason is the name's tip (`held`).
    notes: [...(after ? [after] : []), ...(thread.thenBuild ? ["then its build"] : []), ...(thread.held ? ["could not start"] : [])],
    minutes: thread.minutes ?? null,
    state: host?.state ?? "proposed",
    held: thread.held?.why ?? null,
    sessionId: host?.sessionId ?? null,
    ways: host?.notes ?? [],
    changed: host?.state === "changed" ? changedWords(thread, facts) : [],
  };
}

/** What a master's change moved on a thread he approved, each with the value he approved, in words. */
export function changedWords(thread: PlanThread, facts: PlanFacts): string[] {
  const mark = thread.changed;
  if (!mark) return ["changed since your Start"];
  const was = mark.was as Record<string, unknown>;
  return mark.fields.map((field) => {
    const old = was[field];
    switch (field) {
      case "pick":
        return old ? `model was ${pickLabel(old as RolePick)}` : "model was the recipe's";
      case "review":
        return `review was ${inSentence(reviewWords((old ?? undefined) as PlanThread["review"], facts.review))}`;
      case "computer":
        // As he approved it: a build with no computer named then was Docket's to place.
        return `computer was ${inSentence(facts.computerOf((old ?? undefined) as string | undefined, placedByLoad({ ...thread, computer: (old ?? undefined) as string | undefined })).name)}`;
      case "title":
        return typeof old === "string" ? `was "${old}"` : "renamed";
      case "threadType":
        return typeof old === "string" ? `was a ${kindWord(old as PlanKind).toLowerCase()}` : "kind changed";
      case "brief":
        return "brief changed";
      case "round":
        return "moved from another round";
      case "after":
        return "what it waits for changed";
      default:
        return `${field} changed`;
    }
  });
}

/** Threads of one round that run the same way, in the order of kinds; a thread alone in its way stays a thread. */
export function rowsOf(roundId: string, threads: readonly ThreadRow[]): PlanRow[] {
  if (threads.length <= GROUPED_OVER) return threads.map((thread) => ({ is: "thread", thread, key: thread.id }));
  const groups = new Map<string, GroupRow>();
  for (const kind of KIND_ORDER) {
    for (const thread of threads) {
      if (thread.kind !== kind) continue;
      const key = [roundId, kind, pickKey(thread.model), thread.review, thread.computer.key].join("|");
      const group = groups.get(key) ?? { key, kind, type: thread.type, model: thread.model, review: thread.review, computer: thread.computer, threads: [] };
      group.threads.push(thread);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map((group) => (group.threads.length === 1 ? { is: "thread", thread: group.threads[0]!, key: group.threads[0]!.id } : { is: "group", group, key: group.key }));
}

function kindsOf(threads: readonly ThreadRow[]): string[] {
  return KIND_ORDER.flatMap((kind) => {
    const n = threads.filter((thread) => thread.kind === kind).length;
    return n ? [kindCount(kind, n)] : [];
  });
}

/** The host's state of a thread that began, in the card's counts; one that has not begun is in none. */
const HOST_COUNTS: Partial<Record<HostThreadState, LiveState>> = { starting: "working", queued: "working", running: "working", rest: "done", landed: "done" };

function tallyOf(all: readonly ThreadRow[], stateOf: PlanFacts["stateOf"]): Tally {
  // What waits for his press is no part of the round's counts until he starts it.
  const threads = all.filter((thread) => !waitsForHim(thread));
  const tally: Tally = { needs: 0, failed: 0, working: 0, review: 0, done: 0, total: threads.length };
  for (const thread of threads) {
    const state = (thread.sessionId ? stateOf?.(thread.sessionId) : null) ?? HOST_COUNTS[thread.state];
    if (state) tally[state] += 1;
  }
  return tally;
}

const sum = (tallies: readonly Tally[]): Tally =>
  tallies.reduce((a, b) => ({ needs: a.needs + b.needs, failed: a.failed + b.failed, working: a.working + b.working, review: a.review + b.review, done: a.done + b.done, total: a.total + b.total }), {
    needs: 0,
    failed: 0,
    working: 0,
    review: 0,
    done: 0,
    total: 0,
  });

/** A started thread's state as the window's rows have it (`threadStateOf`), in the card's counts. */
export function liveOf(state: ThreadState): LiveState {
  switch (state) {
    case "waiting":
      return "needs";
    case "failed":
      return "failed";
    case "watching":
      return "review";
    case "working":
    case "queued":
    case "paused":
      return "working";
    default:
      return "done";
  }
}

/**
 * The presses. Before his first Start: Start for everything and, while several rounds wait, the first of them alone.
 * After it: Start for exactly the rows the card lists as waiting, named by what they are ("Start 1 added thread"); else
 * the next round that waits on his word. A round on his word also has Start now in its heading's menu.
 */
function pressesOf(host: HostView, rounds: readonly RoundView[], planStarted: boolean): Pick<PlanView, "press" | "roundOnly"> {
  const indexOf = (id: string): number => rounds.find((round) => round.id === id)?.index ?? 0;
  const waiting = rounds.flatMap((round) => round.waiting);
  if (planStarted && waiting.length) {
    const changed = waiting.filter((row) => row.state === "changed").length;
    const added = waiting.length - changed;
    const what = !changed ? count(added, "added thread", "added threads") : !added ? count(changed, "changed thread", "changed threads") : count(waiting.length, "thread", "threads");
    return { press: { label: `Start ${what}`, call: { do: "start", scope: { items: waiting.map((row) => row.id) } } }, roundOnly: null };
  }
  if (!planStarted && host.toApprove > 0) {
    const held = host.rounds.filter((round) => round.toApprove > 0);
    const first = held[0];
    return {
      press: { label: "Start", call: { do: "start", scope: "all" } },
      roundOnly: held.length > 1 && first ? { label: `${roundWord(indexOf(first.id))} only`, call: { do: "start", scope: { round: first.id } } } : null,
    };
  }
  // Everything is approved: the next round, in order, that waits for his word.
  const next = host.rounds.find((round) => round.state === "press" && (rounds.find((view) => view.id === round.id)?.threads ?? 0) > 0);
  if (next) return { press: { label: `Start ${roundWord(indexOf(next.id)).toLowerCase()}`, call: { do: "release", round: next.id } }, roundOnly: null };
  return { press: null, roundOnly: null };
}

/** A thread that waits for his press: one he has not approved, or one the master changed since. */
const waitsForHim = (row: Pick<ThreadRow, "state">): boolean => row.state === "proposed" || row.state === "changed";

function roundView(round: PlanRound, index: number, rows: readonly ThreadRow[], host: HostRound | undefined, facts: PlanFacts, planStarted: boolean, above: boolean): RoundView {
  const started = host?.state === "released";
  const paused = host?.state === "paused";
  // A later round of a started plan is his to begin now or to hold; the first begins with Start, and one that waits on
  // his word already offers its Start in the foot.
  const his = planStarted && index > 0 && !started && rows.length > 0;
  const waiting = planStarted ? rows.filter(waitsForHim) : [];
  // Start now lets the round begin; it starts only what he approved, so a round with none of that offers no Start now.
  const approvedWork = rows.some((row) => !waitsForHim(row) && row.state !== "dropped");
  return {
    id: round.id,
    index,
    title: roundWord(index),
    name: round.name?.trim() || null,
    note: round.note?.trim() || null,
    count: count(rows.length, "thread", "threads"),
    kinds: kindsOf(rows),
    starts: paused ? "On hold" : startsWords(round.begins, index, above),
    started,
    tally: started ? tallyOf(rows, facts.stateOf) : null,
    rows: rowsOf(round.id, planStarted ? rows.filter((row) => !waitsForHim(row)) : rows),
    threads: rows.length,
    waiting,
    release: his && approvedWork ? { label: "Start now", call: { do: "release", round: round.id } } : null,
    hold: his && round.begins !== "press" ? (paused ? { label: "Follow its rule", call: { do: "hold", round: round.id, on: false } } : { label: "Hold", call: { do: "hold", round: round.id, on: true } }) : null,
  };
}

/** The card's view of one answer of the host; null when no plan is proposed. */
export function planView(answer: PlanAnswer | null | undefined, facts: PlanFacts): PlanView | null {
  const plan = answer?.plan;
  if (!plan) return null;
  const host = answer.view ?? readAlone(plan, facts.recipe);
  const threads = plan.threads.filter(live);
  const byId = new Map(plan.threads.map((thread) => [thread.id, thread]));
  const hostThread = new Map(host.threads.map((thread) => [thread.id, thread]));
  const hostRound = new Map(host.rounds.map((round) => [round.id, round]));
  const planStarted = host.rounds.some((round) => round.state === "released");
  const above = !!plan.itself && answer.begins === "starter" && !planStarted;
  const rounds = plan.rounds.map((round, index) => {
    const own = threads.filter((thread) => thread.round === round.id);
    return roundView(
      round,
      index,
      own.map((thread) => threadRow(thread, hostThread.get(thread.id), byId, facts)),
      hostRound.get(round.id),
      facts,
      planStarted,
      above,
    );
  });
  const startedRounds = rounds.filter((round) => round.started);
  const tally = startedRounds.length ? sum(startedRounds.map((round) => round.tally!)) : null;
  const steps = (plan.end?.steps ?? facts.steps).map((step) => step.name);
  const total = count(threads.length, "thread", "threads");
  return {
    rev: plan.rev,
    facts: tally
      ? [`${roundWord(startedRounds.length - 1)} of ${rounds.length}`, ...(answer.finish ? [answer.finish] : [])]
      : [total, ...(rounds.length > 1 ? [count(rounds.length, "round", "rounds")] : above ? ["starts with the batch above"] : []), ...(answer.finish ? [`done ${answer.finish}`] : [])],
    headed: rounds.length > 1,
    rounds,
    end: steps.map((name, i) => (i === 0 ? name : inSentence(name))),
    warnings: answer.warnings ?? [],
    // Before the batch above begins there is nothing to press: not Start, and not a later round on his word.
    ...(above ? { press: null, roundOnly: null } : pressesOf(host, rounds, planStarted)),
    started: startedRounds.length > 0,
    above,
    tally,
    done: tally ? `${tally.done} of ${threads.length} done` : null,
    note: plan.note?.trim() || null,
    waitLine: host.waitLine?.title ?? null,
    ifLimited: plan.ifLimited ?? null,
  };
}

/** The rows of a view as the table lists them with `open` groups unfolded: what the narrow list and the tests count. */
export function shownRows(round: RoundView, open: ReadonlySet<string>): number {
  return round.rows.reduce((n, row) => n + 1 + (row.is === "group" && open.has(row.key) ? row.group.threads.length : 0), 0);
}
