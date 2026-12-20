import { describe, expect, it } from "vitest";
import { diffLines } from "./ResultView";
import { offeredSeats } from "./lineup";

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
  it("seats the models his rules allow, once each, and none he turned off", () => {
    const seats = offeredSeats({
      "claude:claude-fable-5-2": { approved: true },
      "claude:claude-opus-5-5": { approved: false },
      "codex:gpt-6.3-astra": { approved: "orchestrators" },
      "claude:muse-wonder-1.0": { approved: true },
      "codex:muse-wonder-1.0": { approved: true },
    }).map((s) => `${s.provider}:${s.model}`);
    expect(seats).toContain("claude:claude-fable-5-2");
    expect(seats).toContain("codex:gpt-6.3-astra");
    expect(seats).not.toContain("claude:claude-opus-5-5");
    expect(seats.filter((s) => s.endsWith("muse-wonder-1.0"))).toEqual(["claude:muse-wonder-1.0"]);
  });

  it("falls back to the models in use before his rules are read", () => {
    expect(offeredSeats().map((s) => s.model)).toEqual(expect.arrayContaining(["claude-fable-5-2", "claude-opus-5-5", "gpt-6.3-astra"]));
  });
});
