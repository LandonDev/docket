import type { JoinedView, PlanView, RunPlan } from "@server/shared/runPlan";
import type { RolePick, RuleRole } from "@server/shared/standingRules";

/**
 * The card's one seam to the host: the run plan's own types (src/shared/runPlan.ts, its wire
 * src/shared/contract-runplan.ts; docs/agents/run-plan.md). The card reads; it presses nothing.
 */

export type { JoinedView, PlanReview, PlanRound, PlanRun, PlanThread, RoundBegins, RunPlan, Who } from "@server/shared/runPlan";
export type { RunPlanBrief, RunPlanLivePush as PlanLivePush, RunPlanPush as PlanPush } from "@server/shared/contract-runplan";

/** The host's reading of a plan (`viewOf`): each thread's state and resolved model, each round's state, what waits for him. */
export type HostView = PlanView;
export type HostThread = PlanView["threads"][number];
export type HostThreadState = HostThread["state"];
export type HostRound = PlanView["rounds"][number];

/** `runPlan.get`'s answer (`RunPlanResult`), in the fields the card reads. */
export type PlanAnswer = {
  plan: RunPlan | null;
  /** The host's reading of it; a host that sends none leaves the card to read the document alone. */
  view?: PlanView | null;
  /** How a plan of this master begins now; a host from before plans began by themselves sends none. */
  begins?: "now" | "starter" | "ask";
  /** The batch's threads the plan does not name; absent from a host before it told them. */
  joined?: JoinedView[];
  /** The digest of all this shows: a `run-plan-live` push that names another means it moved. */
  shown?: string;
};

/** What of the batch the card reads beside the plan: the recipe its rules hold. */
export type PlanRules = { recipe: Partial<Record<RuleRole, RolePick>> };

export const RUN_PLAN_GET = "runPlan.get";
export const RUN_PLAN_BRIEF = "runPlan.brief";
