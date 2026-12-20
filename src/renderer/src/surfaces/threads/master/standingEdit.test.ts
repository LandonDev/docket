import { describe, expect, it } from "vitest";
import { DEFAULT_STANDING, ownAfterEdit, type StandingRules } from "@server/shared/standingRules";
import { ROLE_ROWS, effectiveOf, formOf, inheritedBy, linesProblem, pickForType, roundChoices, rulesOfForm, scoreOf } from "./standingEdit";

const OPUS = { model: "claude-opus-5-5", reasoning: "high", context1m: true } as const;
const FABLE = { model: "claude-fable-5-2", reasoning: "high", context1m: true } as const;

type Row = { id: string; parentId: string | null; masterId?: string | null; threadRules?: { standing?: StandingRules } | null };
const rows = (list: Row[]) => {
  const byId = new Map(list.map((r) => [r.id, r]));
  return (id: string) => byId.get(id) ?? null;
};

describe("the rules a master's form opens on", () => {
  it("a top master's are its own over the defaults", () => {
    const top: Row = { id: "m", parentId: null, threadRules: { standing: { tests: "suite", recipe: { implementer: OPUS } } } };
    const metaOf = rows([top]);
    expect(inheritedBy(top, metaOf)).toEqual(DEFAULT_STANDING);
    expect(effectiveOf(top, metaOf)).toEqual({ ...DEFAULT_STANDING, tests: "suite", recipe: { implementer: OPUS } });
  });

  it("a sub-master's are its master's, with what it set itself on top", () => {
    const top: Row = { id: "m", parentId: null, threadRules: { standing: { tests: "suite", recipe: { implementer: OPUS } } } };
    const sub: Row = { id: "s", parentId: null, masterId: "m", threadRules: { standing: { recipe: { implementer: FABLE } } } };
    const metaOf = rows([top, sub]);
    expect(inheritedBy(sub, metaOf).recipe.implementer).toEqual(OPUS);
    expect(effectiveOf(sub, metaOf)).toMatchObject({ tests: "suite", recipe: { implementer: FABLE } });
  });

  it("a master this window does not hold, or a loop, ends the chain", () => {
    const far: Row = { id: "s", parentId: null, masterId: "elsewhere" };
    expect(inheritedBy(far, rows([far]))).toEqual(DEFAULT_STANDING);
    const a: Row = { id: "a", parentId: null, masterId: "b" };
    const b: Row = { id: "b", parentId: null, masterId: "a" };
    expect(effectiveOf(a, rows([a, b]))).toEqual(DEFAULT_STANDING);
  });

  it("names the recipe row a new thread of a type takes", () => {
    const rules = { ...DEFAULT_STANDING, recipe: { planner: FABLE, implementer: OPUS } };
    expect(pickForType(rules, "planning")).toEqual(FABLE);
    expect(pickForType(rules, "implementation")).toEqual(OPUS);
    expect(pickForType(rules, "research")).toBeUndefined();
    expect(pickForType(rules, "chat")).toBeUndefined();
  });
});

describe("the form", () => {
  it("lists the five roles in the recipe's order", () => {
    expect(ROLE_ROWS.map((r) => r.label)).toEqual(["Planner", "Implementer", "Prototype", "Research", "Mac and computer use"]);
  });

  it("round-trips the rules it was opened on", () => {
    const rules = { ...DEFAULT_STANDING, recipe: { implementer: OPUS }, review: { opus: 7.25, sol: 8, rounds: 3 }, lines: ["Skip Muse.", "Use Kobra."] };
    expect(formOf(rules)).toMatchObject({ opus: "7.25", sol: "8", rounds: 3, lines: "Skip Muse.\nUse Kobra." });
    expect(rulesOfForm(formOf(rules), rules)).toEqual(rules);
  });

  it("keeps his playbook lines through an edit, so an unchanged form saves nothing", () => {
    const rules = { ...DEFAULT_STANDING, his: ["Ship small.", "Ask before deleting."] };
    expect(rulesOfForm(formOf(rules), rules)).toEqual(rules);
    expect(ownAfterEdit(null, rules, rules, rulesOfForm(formOf(rules), rules)!)).toBeNull();
    expect(rulesOfForm({ ...formOf(rules), ask: "interview" }, rules)!.his).toEqual(rules.his);
  });

  it("reads lines one a line, trimmed, the empty ones dropped", () => {
    expect(rulesOfForm({ ...formOf(DEFAULT_STANDING), lines: "  Skip   Muse. \n\n Use Kobra.\n" })!.lines).toEqual(["Skip Muse.", "Use Kobra."]);
  });

  it("a score is a number from 0 to 10; anything else holds Save", () => {
    expect(scoreOf("9")).toBe(9);
    expect(scoreOf(" 7.25 ")).toBe(7.25);
    expect(scoreOf("10")).toBe(10);
    for (const bad of ["", "11", "-1", "nine", "9.", "1e1", "7.255"]) expect(scoreOf(bad)).toBeNull();
    expect(rulesOfForm({ ...formOf(DEFAULT_STANDING), opus: "eleven" })).toBeNull();
  });

  it("with no reviews the bar keeps what it was, whatever the fields hold", () => {
    const rules = rulesOfForm({ ...formOf(DEFAULT_STANDING), rounds: 0, opus: "" }, DEFAULT_STANDING);
    expect(rules!.review).toEqual({ opus: 9, sol: 8, rounds: 0 });
  });

  it("offers none and one to five rounds, and a larger number the master set", () => {
    expect(roundChoices(2).map((c) => c.label)).toEqual(["None", "1", "2", "3", "4", "5"]);
    expect(roundChoices(10).map((c) => c.value)).toEqual(["0", "1", "2", "3", "4", "5", "10"]);
  });

  it("a save keeps only what the form changed against the rules above", () => {
    const inherited = { ...DEFAULT_STANDING, recipe: { implementer: OPUS }, tests: "suite" as const };
    const edited = rulesOfForm({ ...formOf(inherited), ask: "interview" }, inherited)!;
    expect(ownAfterEdit(null, inherited, inherited, edited)).toEqual({ ask: "interview" });
    expect(ownAfterEdit(null, inherited, inherited, rulesOfForm(formOf(inherited), inherited)!)).toBeNull();
  });

  it("lines past what the host keeps hold Save and say which limit", () => {
    expect(linesProblem("a\nb")).toBeNull();
    expect(linesProblem(Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n"))).toBe("At most 24 lines");
    expect(linesProblem("x".repeat(501))).toBe("At most 500 characters a line");
    // Empty lines do not count.
    expect(linesProblem(Array.from({ length: 24 }, (_, i) => `line ${i}`).join("\n\n"))).toBeNull();
    expect(rulesOfForm({ ...formOf(DEFAULT_STANDING), lines: "x".repeat(501) })).toBeNull();
  });
});
