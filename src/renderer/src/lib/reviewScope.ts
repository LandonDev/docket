import type { ReviewState } from "@server/shared/contract";
import {
  DEFAULT_REVIEW_SETTINGS,
  ReviewSettingsSchema,
  type ReviewSettings,
} from "@server/shared/review";
import { modelApproved } from "@server/shared/rulesValues";
import { stepRungs, type Reasoning } from "@server/shared/catalog";
import type { HarnessId } from "./session";
import { modelsFor, resolveModel } from "./models";
import { readHome } from "./settingsHome";

/** Review-before-merge settings as the renderer reads them (chrome/ReviewFields.tsx edits them). */

export type ReviewScope = ReviewState;

export function parseReviewScope(raw: unknown): ReviewScope {
  const r = (raw ?? {}) as Record<string, unknown>;
  const parse = (v: unknown): ReviewSettings | null => {
    const p = ReviewSettingsSchema.safeParse(v);
    return p.success ? p.data : null;
  };
  const override = parse(r.override);
  const global = parse(r.global);
  const home = readHome(r.home);
  return {
    override,
    global,
    settings: parse(r.settings) ?? override ?? global ?? DEFAULT_REVIEW_SETTINGS,
    source: r.source === "project" || r.source === "global" ? r.source : "default",
    ...(home ? { home } : {}),
  };
}

/** The approved, runnable models of a provider, keyed by the native id the server stores. */
export function reviewerModelOptions(
  provider: string,
  environmentId: string,
  rules: Parameters<typeof modelApproved>[0] | undefined,
): { value: string; label: string }[] {
  return modelsFor(provider as HarnessId, environmentId)
    .map((m) => ({ value: m.nativeId ?? m.id, label: m.name }))
    .filter((o) => !rules || modelApproved(rules, provider as never, o.value));
}

/** The catalog row a set names, or null when this harness's catalog has
 *  not arrived (resolveModel would answer another harness's default). */
export function reviewerModel(s: Pick<ReviewSettings, "provider" | "model">, environmentId?: string) {
  const model = resolveModel(s.provider as HarnessId, s.model || undefined, environmentId);
  return model.harness === s.provider ? model : null;
}

/** The efforts a review may run at: its model's steps. A review runs inside its minutes (Wait at most), so a mode
 *  that may work a day (Persistent, catalog.ts MODE_RUNGS) is never one of them, on any model. */
export function reviewEfforts(ladder: readonly Reasoning[]): Reasoning[] {
  return stepRungs(ladder);
}
