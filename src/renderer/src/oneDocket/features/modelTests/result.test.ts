import { describe, expect, it } from "vitest";
import { diffLines } from "./ResultView";
import { CATALOG } from "@shared/catalog";
import { FENCE_PROVIDERS, fenceable } from "@shared/modelTests";
import { FIXTURE_ALLOWED, FIXTURE_CATALOG } from "./fixtures";
import { fenceChoice, firstPicks, offeredSeats, savedLineup, seatsFor } from "./lineup";
import { fencedRunLine } from "./RunSheet";

describe("a result's change", () => {
  it("keeps each file's name before its hunks and drops the header lines", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1..2 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "diff --git a/src/b.ts b/src/b.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/b.ts",
      "@@ -0,0 +1 @@",
      "+added",
    ].join("\n");
    expect(diffLines(diff)).toEqual([
      { file: "src/a.ts" },
      { text: "@@ -1 +1 @@" },
      { text: "-old" },
      { text: "+new" },
      { file: "src/b.ts" },
      { text: "@@ -0,0 +1 @@" },
      { text: "+added" },
    ]);
  });
});

describe("the seats a run may use", () => {
  const names = (catalogs: Parameters<typeof offeredSeats>[0], allowed: Parameters<typeof offeredSeats>[1]) => offeredSeats(catalogs, allowed).map((s) => `${s.provider}:${s.model}`);

  it("seats every catalog model his rules have not turned off, an Antigravity and a Muse Code model among them", () => {
    const seats = names([FIXTURE_CATALOG], FIXTURE_ALLOWED);
    expect([...seats].sort()).toEqual(
      ["antigravity:gemini-4-neon", "claude:claude-fable-5-2", "claude:claude-opus-5-5", "claude:muse-wonder-1.0", "codex:gpt-6.3-astra", "muse:muse-wonder-full-1.0"].sort(),
    );
    // Turned off, and never decided: neither is a subject.
    expect(seats).not.toContain("codex:gpt-6.2-sol");
    expect(seats).not.toContain("claude:claude-sonnet-5-5");
  });

  it("offers nothing of its own: no catalog or no rules is no seat", () => {
    expect(offeredSeats([], FIXTURE_ALLOWED)).toEqual([]);
    expect(offeredSeats([FIXTURE_CATALOG], {})).toEqual([]);
  });

  it("seats a model several harnesses serve once, on Claude Code or Codex where one of them serves it", () => {
    const allowed = { "claude:muse-wonder-1.0": { approved: true }, "codex:muse-wonder-1.0": { approved: true }, "muse:muse-wonder-1.0": { approved: true } };
    const muse = { ...CATALOG.muse, models: [{ id: "muse-wonder-1.0", label: "Muse Wonder 1.0", reasoning: [] }] };
    expect(names([{ ...FIXTURE_CATALOG, muse }], allowed)).toEqual(["claude:muse-wonder-1.0"]);
    // Off on both of those, it is seated on the harness that is left.
    expect(names([{ ...FIXTURE_CATALOG, muse }], { "muse:muse-wonder-1.0": { approved: "orchestrators" } })).toEqual(["muse:muse-wonder-1.0"]);
  });

  it("takes a model only another computer serves from that computer's catalog", () => {
    const here = { claude: FIXTURE_CATALOG.claude, codex: FIXTURE_CATALOG.codex };
    expect(names([here], FIXTURE_ALLOWED)).not.toContain("antigravity:gemini-4-neon");
    expect(names([here, { antigravity: FIXTURE_CATALOG.antigravity }], FIXTURE_ALLOWED)).toContain("antigravity:gemini-4-neon");
  });

  it("runs each seat at high effort, or the nearest its model has", () => {
    const low = { ...CATALOG.muse, models: [{ id: "small-1.0", label: "Small 1.0", reasoning: ["low" as const, "medium" as const], defaultReasoning: "medium" as const }] };
    const seats = offeredSeats([{ ...FIXTURE_CATALOG, muse: low }], { ...FIXTURE_ALLOWED, "muse:small-1.0": { approved: true } });
    expect(seats.find((s) => s.model === "small-1.0")?.reasoning).toBe("medium");
    expect(seats.filter((s) => s.model !== "small-1.0").every((s) => s.reasoning === "high")).toBe(true);
  });

  it("gives a fenced test only the models a fence holds", () => {
    const seats = offeredSeats([FIXTURE_CATALOG], FIXTURE_ALLOWED);
    expect(seatsFor(seats, false)).toEqual(seats);
    const fenced = seatsFor(seats, true);
    expect(fenced.length).toBeGreaterThan(0);
    expect(fenced.every((s) => fenceable(s.provider))).toBe(true);
    expect(new Set(fenced.map((s) => s.provider))).toEqual(new Set(FENCE_PROVIDERS));
  });

  it("starts from the first three until he has picked, then from his picks that are still offered", () => {
    const seats = offeredSeats([FIXTURE_CATALOG], FIXTURE_ALLOWED);
    expect(savedLineup(seats, null).map((s) => s.model)).toEqual(["claude-fable-5-2", "claude-opus-5-5", "gpt-6.3-astra"]);
    expect(savedLineup(seats, ["antigravity/gemini-4-neon/high", "codex/gone/high"]).map((s) => s.model)).toEqual(["gemini-4-neon"]);
  });

  it("shows the fence at his press, the saved test's own, a paste, then his default; and sends none while his default is not read", () => {
    const none = { chosen: null, saved: null, pasted: false, his: null };
    // His default not read and nothing said: the dialog sends no `fenced`, and the host applies his default.
    expect(fenceChoice(none)).toEqual({ fenced: false, known: false });
    expect(fenceChoice({ ...none, his: true })).toEqual({ fenced: true, known: true });
    expect(fenceChoice({ ...none, his: false })).toEqual({ fenced: false, known: true });
    expect(fenceChoice({ ...none, pasted: true })).toEqual({ fenced: true, known: true });
    // A saved test keeps its own whatever his default; his press wins over all.
    expect(fenceChoice({ ...none, saved: false, his: true, pasted: true })).toEqual({ fenced: false, known: true });
    expect(fenceChoice({ chosen: false, saved: true, pasted: true, his: true })).toEqual({ fenced: false, known: true });
  });

  it("adds a later catalog's models after the ones already listed, so no row moves under his pointer", () => {
    const here = { claude: FIXTURE_CATALOG.claude, codex: FIXTURE_CATALOG.codex };
    const first = names([here], FIXTURE_ALLOWED);
    // Another computer's catalog lands: its new models follow, and what was listed keeps its place.
    const later = names([here, { claude: { ...FIXTURE_CATALOG.claude, models: [{ id: "claude-far-1.0", label: "Far 1.0", reasoning: [] }, ...FIXTURE_CATALOG.claude.models] }, antigravity: FIXTURE_CATALOG.antigravity }], { ...FIXTURE_ALLOWED, "claude:claude-far-1.0": { approved: true } });
    expect(later.slice(0, first.length)).toEqual(first);
    expect(later.slice(first.length).sort()).toEqual(["antigravity:gemini-4-neon", "claude:claude-far-1.0"].sort());
  });

  it("names the fenced test in a run's one line", () => {
    expect(fencedRunLine(["Reply to a refund request"])).toBe("\u201cReply to a refund request\u201d is fenced, so this run takes Claude Code and Codex alone.");
    expect(fencedRunLine(["A", "B"])).toBe("2 of these tests are fenced, so this run takes Claude Code and Codex alone.");
  });

  it("picks each family's current model the first time, with no version named: a new Opus takes the old one's place", () => {
    const seat = (provider: Seat["provider"], model: string): Seat => ({ provider, model, reasoning: "high" });
    // As the catalog lists them: the newest of a family first.
    const offered = [seat("claude", "claude-fable-5-2"), seat("claude", "claude-fable-5-1"), seat("claude", "claude-opus-5-6"), seat("claude", "claude-opus-5-5"), seat("claude", "claude-sonnet-5-6"), seat("codex", "gpt-6.3-astra"), seat("antigravity", "gemini-4-neon")];
    expect(firstPicks(offered).map((s) => s.model)).toEqual(["claude-fable-5-2", "claude-opus-5-6", "gpt-6.3-astra"]);
    // Where a family is not offered, it is left out.
    expect(firstPicks(offered.filter((s) => s.provider !== "codex")).map((s) => s.model)).toEqual(["claude-fable-5-2", "claude-opus-5-6"]);
  });
});
