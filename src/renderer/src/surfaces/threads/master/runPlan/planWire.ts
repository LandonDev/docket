import type { BatchStepSpec } from "@server/shared/contract-batch";
import type { ReviewRule, RolePick, RuleRole } from "@server/shared/standingRules";
import type { ThreadType } from "../../../../lib/tcserver/types";

/**
 * The run plan as the host sends it, in the fields the card reads. This file is the card's one seam to the host:
 * the shapes are those of the host slice's `src/shared/runPlan.ts` (plans/r7-run-plan.md "The object"), written
 * here by structure until that slice lands, and then these become re-exports of it. Nothing but usePlan.ts,
 * planModel.ts and the fixture reads it.
 */

export type Who = "master" | "him" | "host";

/** How a round begins: when the round before has landed, when it is at rest, or on his press. */
export type RoundBegins = "landed" | "rest" | "press";

export type PlanRound = {
  id: string;
  name?: string;
  note?: string;
  begins: RoundBegins;
  /** Set once the round was let go: by its rule, or by his press. */
  releasedAt?: number;
  releasedBy?: Who;
};

export type PlanReview = { mode: "none" | "rules" | "own"; opus?: number; sol?: number; rounds?: number; recipe?: string; start?: "rest" | "asked" };

export type PlanRun = { sessionId: string; host: string; at: number; pick?: RolePick; by?: Who };

export type PlanThread = {
  id: string;
  round: string;
  title: string;
  threadType: ThreadType;
  /** A sub-master. */
  master?: true;
  role?: RuleRole;
  /** Set only when it differs from the batch's recipe row. */
  pick?: RolePick;
  review?: PlanReview;
  /** "any", "mac", "box" or an environment id; absent: the master's own. */
  computer?: string;
  needs?: string[];
  /** Item ids it waits for. */
  after?: string[];
  minutes?: number;
  thenBuild?: true;
  screen?: true;
  brief?: { sha: string; chars: number; by: Who };
  by?: Who;
  changed?: { by: Who; at: number; fields: string[] };
  approved?: { hash: string; at: number };
  dropped?: { by: Who; at: number };
  /** The host is making its session. */
  starting?: { sessionId: string; host: string; at: number };
  /** The host could not start it, and why. */
  held?: { why: string; at: number };
  runs?: PlanRun[];
};

export type RunPlan = {
  masterId: string;
  rev: number;
  note?: string;
  atOnce?: number;
  /** The end the master proposed, while it differs from the batch's row and waits for a press. */
  end?: { steps: BatchStepSpec[] };
  rounds: PlanRound[];
  threads: PlanThread[];
};

/** A plan thread's state, as the host reads it from the document and what it knows of each session. */
export type HostThreadState = "proposed" | "changed" | "waiting" | "due" | "starting" | "held" | "queued" | "running" | "rest" | "landed" | "dropped";

/** One thread as the host resolved it: its state, the model it would start on or ran on, its newest session. */
export type HostThread = { id: string; state: HostThreadState; pick: RolePick | null; ownPick?: boolean; sessionId?: string; host?: string };

/** One round: let go, ready and waiting for his Start, held by the round before, or waiting for his press. */
export type HostRound = { id: string; state: "released" | "ready" | "held" | "press"; holding: string[]; toApprove: number };

/** What the host read once for the card (`viewOf`): the states and how many threads wait for his press. */
export type HostView = { state: "proposed" | "edited" | "started" | "running" | "done"; threads: HostThread[]; rounds: HostRound[]; toApprove: number };

/** One thing wrong before Start (slice P5): what it is, what it costs, the threads it means. */
export type PlanWarning = { id: string; title: string; detail?: string; threads?: string[] };

/** `runPlan.get`'s answer, and a press's: the plan, or none proposed. The card reads no change log (slice P4 does). */
export type PlanAnswer = {
  plan: RunPlan | null;
  /** The host's reading of it; a host that sends none leaves the card to read the document alone. */
  view?: HostView | null;
  /** Slice P5. */
  warnings?: PlanWarning[];
  /** Slice P5: when the batch is done, as words ("about 11:40 PM"). */
  finish?: string;
};

/** `runPlan.start`'s scope: every thread that waits, one round, or the named threads. */
export type StartScope = "all" | { round: string } | { items: string[] };

/** The `run-plan` push: a master's plan, or how it reads, moved. A window that shows it asks `runPlan.get` again. */
export type PlanPush = { push: "run-plan"; masterId: string; rev: number; state: HostView["state"]; toApprove: number };

/** The first words of the error a press hears when the plan moved since the rev it names. */
export const PLAN_MOVED = "moved:";

/** What of the batch the card reads beside the plan: the recipe and the review bar its rules hold, the end steps. */
export type PlanRules = {
  recipe: Partial<Record<RuleRole, RolePick>>;
  review: ReviewRule | null;
  steps: readonly BatchStepSpec[];
};

export const RUN_PLAN_GET = "runPlan.get";
export const RUN_PLAN_START = "runPlan.start";
export const RUN_PLAN_RELEASE = "runPlan.release";
