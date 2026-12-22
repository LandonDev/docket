import type { BatchStepSpec } from "@server/shared/contract-batch";
import type { PlanView, RunPlan } from "@server/shared/runPlan";
import type { ReviewRule, RolePick, RuleRole } from "@server/shared/standingRules";

/**
 * The card's one seam to the host: the run plan's own types (src/shared/runPlan.ts, its wire
 * src/shared/contract-runplan.ts; docs/agents/run-plan.md), and the two fields the card reads beside them that later
 * slices fill. Nothing but usePlan.ts, planModel.ts and the fixture reads it.
 */

export type { PlanReview, PlanRound, PlanRun, PlanThread, RoundBegins, RunPlan, StartScope, Who } from "@server/shared/runPlan";
export type { RunPlanPush as PlanPush } from "@server/shared/contract-runplan";
export { PLAN_MOVED } from "@server/shared/runPlan";

/** The host's reading of a plan (`viewOf`): each thread's state and resolved model, each round's state, the count that waits for his press. */
export type HostView = PlanView;
export type HostThread = PlanView["threads"][number];
export type HostThreadState = HostThread["state"];
export type HostRound = PlanView["rounds"][number];

/** One thing wrong before Start (slice P5): what it is, what it costs, the threads it means. */
export type PlanWarning = { id: string; title: string; detail?: string; threads?: string[] };

/** `runPlan.get`'s answer and a press's (`RunPlanResult`), in the fields the card reads, with slice P5's two beside them. */
export type PlanAnswer = {
  plan: RunPlan | null;
  /** The host's reading of it; a host that sends none leaves the card to read the document alone. */
  view?: PlanView | null;
  /** How a plan of this master begins now; a host from before plans began by themselves sends none: by his Start. */
  begins?: "now" | "starter" | "ask";
  /** Slice P5. */
  warnings?: PlanWarning[];
  /** Slice P5: when the batch is done, as words ("about 11:40 PM"). */
  finish?: string;
};

/** What of the batch the card reads beside the plan: the recipe and the review bar its rules hold, the end steps. */
export type PlanRules = {
  recipe: Partial<Record<RuleRole, RolePick>>;
  review: ReviewRule | null;
  steps: readonly BatchStepSpec[];
};

export const RUN_PLAN_GET = "runPlan.get";
export const RUN_PLAN_START = "runPlan.start";
export const RUN_PLAN_RELEASE = "runPlan.release";
export const RUN_PLAN_HOLD = "runPlan.hold";
