import { describe, expect, it } from "vitest";
import { emptyAccounts, type AccountsSnapshot } from "@server/shared/accounts";
import { foldLines, lineWords, resetWords, runningKeys, runningLines, type RunningLine } from "./usageLines";

const NOW = Date.UTC(2026, 11, 19, 18, 0);
const HOUR = 60 * 60_000;

function snapshot(provider: "claude" | "codex", rooms: Record<string, number>, updatedAt = NOW): { snapshot: AccountsSnapshot } {
  const made = emptyAccounts();
  made.updatedAt = updatedAt;
  const names = Object.keys(rooms);
  made.providers[provider].profiles = names.map(name => ({ name, email: "", createdAt: 1, active: true }));
  made.providers[provider].reports = names.map(name => ({
    profileName: name,
    ok: true,
    fetchedAt: updatedAt,
    windows: [{ label: provider === "claude" ? "5h" : "5h", usedPercent: 100 - rooms[name]!, resetsAt: NOW + 2 * HOUR }],
  })) as never;
  return { snapshot: made };
}

const thread = (over: Partial<Parameters<typeof runningKeys>[0][number]>) => ({ status: "running", provider: "claude", model: "claude-fable-5-2", account: "one", environmentId: "box", ...over });

describe("runningKeys", () => {
  it("counts a thread whose own turn is on, by host, provider and account, once", () => {
    expect(runningKeys([
      thread({}),
      thread({}),
      thread({ status: "watching", environmentId: "mac", account: "two" }),
      thread({ status: "starting", provider: "codex", model: "gpt-6.3-astra", account: "three" }),
    ])).toEqual(["box\nclaude\none", "box\ncodex\nthree", "mac\nclaude\ntwo"]);
  });

  it("leaves out a thread at rest, a queued one, one with no account and a provider with no accounts", () => {
    expect(runningKeys([
      thread({ status: "idle" }),
      thread({ status: "queued" }),
      thread({ account: null }),
      thread({ provider: "cursor", model: "composer-2.5" }),
    ])).toEqual([]);
  });
});

describe("runningLines", () => {
  it("draws one line per account at work, the tightest first, and none for an account at rest", () => {
    const lines = runningLines(["box\nclaude\none", "box\nclaude\ntwo"], new Map([["box", snapshot("claude", { one: 80, two: 30, rest: 5 })]]), NOW);
    expect(lines.map(line => [line.account, Math.round(line.share! * 100)])).toEqual([["two", 30], ["one", 80]]);
  });

  it("reads an account from the computer whose thread spends from it, not a staler copy elsewhere", () => {
    const snapshots = new Map([
      ["box", snapshot("claude", { one: 40 }, NOW - HOUR)],
      ["mac", snapshot("claude", { one: 90 }, NOW)],
    ]);
    expect(runningLines(["box\nclaude\none"], snapshots, NOW)[0]!.share).toBeCloseTo(0.4);
    expect(runningLines(["pc\nclaude\none"], snapshots, NOW)[0]!.share).toBeCloseTo(0.9);
  });

  it("keeps one line for an account two computers spend from, at the newer reading", () => {
    const snapshots = new Map([
      ["box", snapshot("claude", { one: 40 }, NOW - HOUR)],
      ["mac", snapshot("claude", { one: 35 }, NOW)],
    ]);
    const lines = runningLines(["box\nclaude\none", "mac\nclaude\none"], snapshots, NOW);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.share).toBeCloseTo(0.35);
  });

  it("draws nothing for an account no computer has read", () => {
    expect(runningLines(["box\nclaude\none"], new Map(), NOW)).toEqual([]);
  });
});

const line = (over: Partial<RunningLine>): RunningLine => ({ provider: "claude", account: "one", share: 0.5, resetsAt: null, limited: null, ...over });

describe("foldLines", () => {
  it("draws up to three, else the two tightest and a count", () => {
    const five = ["a", "b", "c", "d", "e"].map(account => line({ account }));
    expect(foldLines(five.slice(0, 3))).toEqual({ shown: five.slice(0, 3), more: 0 });
    expect(foldLines(five)).toEqual({ shown: five.slice(0, 2), more: 3 });
  });
});

describe("lineWords", () => {
  it("says the share left while there is room", () => {
    expect(lineWords(line({ share: 0.62, resetsAt: NOW + HOUR }), NOW)).toEqual({ words: "62% left", warn: false });
  });

  it("says when room comes back, in the warning tone, once the account is low or limited", () => {
    const at = NOW + 2 * HOUR;
    expect(lineWords(line({ share: 0.04, resetsAt: at }), NOW)).toEqual({ words: resetWords(at, NOW), warn: true });
    expect(lineWords(line({ share: 0, limited: { until: at } }), NOW)).toEqual({ words: resetWords(at, NOW), warn: true });
    expect(lineWords(line({ share: 0.04 }), NOW)).toEqual({ words: "4% left", warn: true });
    expect(lineWords(line({ share: null, limited: { until: null } }), NOW)).toEqual({ words: "Limited", warn: true });
  });

  it("names a reset within a day by the clock and a later one by how far off it is", () => {
    expect(resetWords(NOW + 2 * HOUR, NOW)).toMatch(/^resets \d{1,2}:\d{2} [AP]M$/);
    expect(resetWords(NOW + 72 * HOUR, NOW)).toBe("resets in 3d");
  });
});
