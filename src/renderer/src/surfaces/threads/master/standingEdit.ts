import { DEFAULT_STANDING, RULE_ROLES, STANDING_LINES_MAX, STANDING_LINE_CHARS, effectiveStanding, roleOfStart, type EffectiveRules, type RolePick, type RuleRole } from "@server/shared/standingRules";
import type { SessionMeta } from "../../../lib/tcserver/types";

/**
 * A master's standing rules in the rules dialog, pure: the rules above it
 * and the ones its threads obey as this window knows the chain of masters
 * (the host's own resolve is masterRules.ts) and the form's values. Save
 * lays only the fields he changed on the master's own rules
 * (`ownAfterEdit`); the master writes the same rules with `batch_rules`.
 */

type Chain = Pick<SessionMeta, "id" | "parentId" | "masterId" | "threadRules">;

/** How far up a chain of masters this window reads, as the host does. */
const CHAIN_MAX = 8;

/** The masters above this one, the top one first; one this window does not hold ends the chain. */
function above(master: Chain, metaOf: (id: string) => Chain | null | undefined): Chain[] {
  const chain: Chain[] = [];
  let at = master;
  for (let i = 0; i < CHAIN_MAX && at.masterId && !at.parentId && at.masterId !== at.id; i++) {
    const up = metaOf(at.masterId);
    if (!up || chain.includes(up) || up.id === master.id) break;
    chain.unshift(up);
    at = up;
  }
  return chain;
}

/** The first master above whose row this window does not hold (an archived one is in no live list), else null. */
export function missingAbove(master: Chain, metaOf: (id: string) => Chain | null | undefined): string | null {
  const top = above(master, metaOf)[0] ?? master;
  return top.masterId && !top.parentId && !metaOf(top.masterId) ? top.masterId : null;
}

/** What stands above a master: the form's values for whatever it has not set itself. */
export function inheritedBy(master: Chain, metaOf: (id: string) => Chain | null | undefined): EffectiveRules {
  return effectiveStanding(above(master, metaOf).map((m) => m.threadRules?.standing));
}

/** The rules a master's threads obey now. */
export function effectiveOf(master: Chain, metaOf: (id: string) => Chain | null | undefined): EffectiveRules {
  return effectiveStanding([...above(master, metaOf), master].map((m) => m.threadRules?.standing));
}

/** The recipe row a new thread of this type takes, when the master has one. */
export function pickForType(rules: EffectiveRules, threadType: string): RolePick | undefined {
  const role = roleOfStart(threadType);
  return role ? rules.recipe[role] : undefined;
}

export const ROLE_ROWS: { role: RuleRole; label: string }[] = [
  { role: "planner", label: "Planner" },
  { role: "implementer", label: "Implementer" },
  { role: "prototype", label: "Prototype" },
  { role: "research", label: "Research" },
  { role: "computer", label: "Mac and computer use" },
];

/** The form: the rules as fields hold them. Scores are text while he types; lines are one a line. */
export type StandingForm = {
  recipe: Partial<Record<RuleRole, RolePick>>;
  opus: string;
  sol: string;
  rounds: number;
  tests: EffectiveRules["tests"];
  ask: EffectiveRules["ask"];
  /** His pick for the run plan; null until he picks, since the host says how it begins now (`runPlan.get`). */
  askPlan: boolean | null;
  lines: string;
};

export function formOf(rules: EffectiveRules): StandingForm {
  return {
    recipe: { ...rules.recipe },
    opus: String(rules.review.opus),
    sol: String(rules.review.sol),
    rounds: rules.review.rounds,
    tests: rules.tests,
    ask: rules.ask,
    askPlan: null,
    lines: rules.lines.join("\n"),
  };
}

/** A pass score as typed: a number from 0 to 10, or null. */
export function scoreOf(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 10 ? n : null;
}

/** The rounds the toggle offers: none, one to five, and the batch's own number when the master set a larger one. */
export function roundChoices(current: number): { value: string; label: string }[] {
  const counts = [0, 1, 2, 3, 4, 5];
  if (!counts.includes(current)) counts.push(current);
  return counts.map((n) => ({ value: String(n), label: n === 0 ? "None" : String(n) }));
}

/** The lines as the host keeps them: one a line, spaces folded, the empty ones dropped. */
export function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Why the host would refuse the lines (it keeps at most 24, of 500 characters each), or null. */
export function linesProblem(text: string): string | null {
  const lines = linesOf(text);
  if (lines.length > STANDING_LINES_MAX) return `At most ${STANDING_LINES_MAX} lines`;
  if (lines.some((l) => l.length > STANDING_LINE_CHARS)) return `At most ${STANDING_LINE_CHARS} characters a line`;
  return null;
}

/** The form as rules, or null while a score does not read as one or the lines run past what the host keeps. With no reviews the bar keeps what it was. */
export function rulesOfForm(form: StandingForm, was: EffectiveRules = DEFAULT_STANDING): EffectiveRules | null {
  const opus = form.rounds === 0 ? (scoreOf(form.opus) ?? was.review.opus) : scoreOf(form.opus);
  const sol = form.rounds === 0 ? (scoreOf(form.sol) ?? was.review.sol) : scoreOf(form.sol);
  if (opus === null || sol === null || linesProblem(form.lines)) return null;
  const recipe: Partial<Record<RuleRole, RolePick>> = {};
  for (const role of RULE_ROLES) if (form.recipe[role]) recipe[role] = form.recipe[role];
  return {
    recipe,
    review: { opus, sol, rounds: form.rounds },
    tests: form.tests,
    ask: form.ask,
    ...((form.askPlan ?? was.askPlan) ? { askPlan: true } : {}),
    lines: linesOf(form.lines),
    // His playbook page is not the form's: it goes back as it came, or an unchanged form would read as changed.
    ...(was.his ? { his: was.his } : {}),
  };
}
