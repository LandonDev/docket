import type { FailureKind } from "@server/shared/events";
import { isPickedProvider, routedProviderOf } from "@server/shared/accounts";

/**
 * What the failure card offers per kind. Never more than three; Retry is
 * always last. Sign in is only an action where this window can open the
 * Aliax sign-in (a thread on this Mac, in the desktop app): a thread on the
 * box, or a browser window, gets the note instead and Route automatically
 * takes its place.
 */
export type FailureActionId = "route" | "pick-account" | "sign-in" | "add-key" | "open-accounts" | "compact-retry" | "use-1m" | "pick-model" | "retry";

export interface FailureAction {
  id: FailureActionId;
  label: string;
}

export interface FailureActionContext {
  /** The thread's provider: only claude and codex threads route through Aliax accounts. */
  provider: string;
  /** The thread's model: a Meta row routes through Meta keys, whatever the harness. */
  model?: string | null;
  /** This window can open the Aliax sign-in for the thread's host (an Antigravity thread: its key there may sign in). */
  signInHere: boolean;
  /** A cap's verdict, and a refused model's: whether another account could take the model (absent: the host did not say). */
  roomElsewhere?: boolean;
  /** The thread's model has a 1M window it is not on yet (`supportsContext1m`, the meta's `context1m` off). */
  offers1m?: boolean;
}

export const SIGN_IN_ELSEWHERE_NOTE = "Sign in on the Mac, the box never signs in.";
/** agy keeps the sign-in on the thread's own computer: a window whose key there may not sign in is told where. */
export const GOOGLE_SIGN_IN_ELSEWHERE_NOTE = "Sign in again on Accounts, in a window that manages this thread's computer.";

const LABELS: Record<FailureActionId, string> = {
  route: "Route automatically",
  "pick-account": "Pick another account",
  "sign-in": "Sign in",
  "add-key": "Add key…",
  "open-accounts": "Open accounts",
  "compact-retry": "Compact and retry",
  "use-1m": "Continue with 1M context",
  "pick-model": "Continue on another model",
  retry: "Retry",
};

const MAX_ACTIONS = 3;

function ids(kind: FailureKind, ctx: FailureActionContext): FailureActionId[] {
  if (ctx.provider === "antigravity") return googleIds(kind, ctx);
  const routed = isPickedProvider(ctx.provider);
  const meta = routedProviderOf(ctx.provider, ctx.model) === "meta";
  switch (kind) {
    case "key_invalid":
      return ["open-accounts", "retry"];
    case "oauth_expired":
      if (!routed) return ["retry"];
      return ctx.signInHere ? ["sign-in", "route", "retry"] : ["route", "pick-account", "retry"];
    case "account_unknown":
      // A Meta thread with no key on this host: the fix is a key, not a route.
      if (meta) return ["add-key", "retry"];
      return routed ? ["route", "pick-account", "retry"] : ["retry"];
    case "token_expired":
      return routed ? ["route", "pick-account", "retry"] : ["retry"];
    case "rate_limited":
    case "quota":
      // A Meta key's per-minute limit lifts on its own and its quota is billing: the keys, not the model.
      if (meta) return ["route", "pick-account", "retry"];
      // A cap is per account and model: another account while one has room, else another model.
      if (routed && ctx.roomElsewhere !== false) return ["route", "pick-model", "retry"];
      return ["pick-model", "retry"];
    case "model_not_on_plan":
    case "account_setup":
      // The plan, or the setup Codex could not finish, is the account's: another account while one could take the
      // model, else another model.
      return routed && ctx.roomElsewhere !== false ? ["route", "pick-model", "retry"] : ["pick-model", "retry"];
    case "model_unavailable":
      return ["pick-model", "retry"];
    case "context_thrash":
      // A window the fixed overhead fills: a bigger one, else a model with one.
      return ctx.offers1m ? ["use-1m", "pick-model", "retry"] : ["pick-model", "retry"];
    case "context_overflow":
      // The window refused one request: squeeze it, else a bigger one.
      return ctx.offers1m ? ["compact-retry", "use-1m", "retry"] : ["compact-retry", "retry"];
    case "network":
    case "harness_crashed":
    case "turn_ended":
    case "unknown":
      return ["retry"];
  }
}

/**
 * An Antigravity thread's: agy holds its own Google sign-in on the thread's computer, so signing in again there is
 * the fix for a lapsed one. Nothing routes a Google account by itself (docs/agents/antigravity.md "Holding and switching"): at a quota
 * stop he picks another of his accounts signed in on that computer, while one has room.
 */
function googleIds(kind: FailureKind, ctx: FailureActionContext): FailureActionId[] {
  switch (kind) {
    case "oauth_expired":
      return ctx.signInHere ? ["sign-in", "retry"] : ["retry"];
    case "rate_limited":
    case "quota":
      return ctx.roomElsewhere ? ["pick-account", "pick-model", "retry"] : ["pick-model", "retry"];
    case "account_unknown":
      return ["pick-account", "retry"];
    default:
      return ids(kind, { ...ctx, provider: "" });
  }
}

export function failureActions(kind: FailureKind, ctx: FailureActionContext): FailureAction[] {
  const list = ids(kind, ctx).slice(0, MAX_ACTIONS);
  // Retry closes every set, whatever the kind added before it.
  const ordered = [...list.filter((id) => id !== "retry"), "retry" as const];
  return ordered.map((id) => ({ id, label: LABELS[id] }));
}

/** The note under the lines when signing in is not something this window can do: where it can be done. */
export function failureNote(kind: FailureKind, ctx: FailureActionContext): string | null {
  if (kind !== "oauth_expired" || ctx.signInHere) return null;
  if (ctx.provider === "antigravity") return GOOGLE_SIGN_IN_ELSEWHERE_NOTE;
  return isPickedProvider(ctx.provider) ? SIGN_IN_ELSEWHERE_NOTE : null;
}
