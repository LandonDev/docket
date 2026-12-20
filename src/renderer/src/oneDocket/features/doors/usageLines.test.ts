import { describe, expect, it } from "vitest";
import { emptyAccounts, type AccountsSnapshot } from "@server/shared/accounts";
import { REAL_KEYS, realShape } from "./usageShape.fixtures";
import { foldLines, lineSaid, lineWords, modelName, resetWords, runningKeys, runningLines, shortNames, spendsAt, type RunningLine } from "./usageLines";

const NOW = Date.UTC(2026, 11, 19, 18, 0);
const HOUR = 60 * 60_000;

type Windows = Record<string, number>;
/** A computer's reading: per account, the share left in each window by label (a bare number is the 5h window). */
function snapshot(provider: "claude" | "codex", rooms: Record<string, number | Windows>, updatedAt = NOW): { snapshot: AccountsSnapshot } {
  const made = emptyAccounts();
  made.updatedAt = updatedAt;
  const names = Object.keys(rooms);
  made.providers[provider].profiles = names.map(name => ({ name, email: "", createdAt: 1, active: true }));
  made.providers[provider].reports = names.map(name => {
    const windows = typeof rooms[name] === "number" ? { "5h": rooms[name] } : rooms[name]!;
    return { profileName: name, ok: true, fetchedAt: updatedAt, windows: Object.entries(windows).map(([label, left]) => ({ label, usedPercent: 100 - left, resetsAt: NOW + 2 * HOUR })) };
  }) as never;
  return { snapshot: made };
}

const thread = (over: Partial<Parameters<typeof runningKeys>[0][number]>) => ({ status: "running", provider: "claude", model: "claude-fable-5-2", account: "one", environmentId: "box", ...over });
const FABLE = "claude\nclaude\nclaude-fable-5-2";
const OPUS = "claude\nclaude\nclaude-opus-5-5";
const key = (host: string, model: string, account: string) => [host, model, account].join("\n");
const read = (lines: RunningLine[]) => lines.map(line => [line.model, Math.round(line.share * 100)]);

describe("runningKeys", () => {
  it("counts a thread whose own turn is on, by host, provider, model and account, once", () => {
    expect(runningKeys([
      thread({}),
      thread({}),
      thread({ status: "watching", environmentId: "mac", account: "two" }),
      thread({ status: "starting", provider: "codex", model: "gpt-6.3-astra", account: "three" }),
    ])).toEqual([key("box", FABLE, "one"), "box\ncodex\ncodex\ngpt-6.3-astra\nthree", key("mac", FABLE, "two")]);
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
  it("draws one line per model at work under its short name, the tightest first, and none for a model at rest", () => {
    const snapshots = new Map([["box", snapshot("claude", { one: 80, two: 30, rest: 5 })]]);
    const lines = runningLines([key("box", FABLE, "one"), key("box", OPUS, "two")], snapshots, NOW);
    expect(read(lines)).toEqual([["Opus 5.5", 30], ["Fable 5.2", 80]]);
    expect(modelName("codex", "codex", "gpt-6.3-astra")).toBe("GPT-6.3 Astra");
    expect(modelName("codex", "codex", "gpt-9-nova")).toBe("GPT-9 Nova");
    expect(modelName("claude", "claude", "")).toBe("Claude");
  });

  it("binds a line at its model's own cap when that is tighter than the account's general windows", () => {
    const snapshots = new Map([["box", snapshot("claude", { one: { "5h": 90, Weekly: 32, Fable: 0 } })]]);
    const [fable] = runningLines([key("box", FABLE, "one")], snapshots, NOW);
    expect(fable).toMatchObject({ model: "Fable 5.2", share: 0, limited: true, resetsAt: NOW + 2 * HOUR });
    expect(lineWords(fable!, NOW)).toEqual({ words: resetWords(NOW + 2 * HOUR, NOW), warn: true });
  });

  it("leaves another model's line alone when one model is limited on the account they share", () => {
    const made = snapshot("claude", { one: { "5h": 90, Weekly: 32, Fable: 0 } });
    made.snapshot.providers.claude.headroom = { one: { room: 0, throttledUntil: NOW + HOUR, ratePerMin: 1, seenAt: NOW } };
    const lines = runningLines([key("box", FABLE, "one"), key("box", OPUS, "one")], new Map([["box", made]]), NOW);
    expect(lines.map(line => [line.model, Math.round(line.share * 100), line.limited])).toEqual([["Fable 5.2", 0, true], ["Opus 5.5", 32, false]]);
  });

  it("keeps one line for a model on two accounts: the tightest drawn, the other named behind it", () => {
    const snapshots = new Map([["box", snapshot("claude", { one: 70, two: 12 })]]);
    const lines = runningLines([key("box", OPUS, "one"), key("box", OPUS, "two")], snapshots, NOW);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.share).toBeCloseTo(0.12);
    expect(lines[0]!.accounts.map(row => row.account)).toEqual(["two", "one"]);
    expect(lineSaid(lines[0]!, NOW)).toBe("Claude Opus 5.5, 12% left, account two; account one, 70% left");
  });

  it("reads an account from the computer whose thread spends from it, not a staler copy elsewhere", () => {
    const snapshots = new Map([
      ["box", snapshot("claude", { one: 40 }, NOW - HOUR)],
      ["mac", snapshot("claude", { one: 90 }, NOW)],
    ]);
    expect(runningLines([key("box", FABLE, "one")], snapshots, NOW)[0]!.share).toBeCloseTo(0.4);
    expect(runningLines([key("pc", FABLE, "one")], snapshots, NOW)[0]!.share).toBeCloseTo(0.9);
  });

  it("keeps one line for an account two computers spend from, at the newer reading", () => {
    const snapshots = new Map([
      ["box", snapshot("claude", { one: 40 }, NOW - HOUR)],
      ["mac", snapshot("claude", { one: 35 }, NOW)],
    ]);
    const lines = runningLines([key("box", FABLE, "one"), key("mac", FABLE, "one")], snapshots, NOW);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.share).toBeCloseTo(0.35);
  });

  it("reads a model where routing sends it, not on an account its row names where the model has no room (2026-12-20)", () => {
    // His shape: two Fable rows, one on an account whose Fable cap is spent and closed to Fable; three Opus rows, one
    // on an account its provider throttles for under an hour while routing still sends Opus to it. Both lines once
    // drew empty with a warning-coloured reset.
    const snapshots = new Map([["mac", { snapshot: realShape(NOW) }], ["box", { snapshot: realShape(NOW) }]]);
    const lines = runningLines(REAL_KEYS, snapshots, NOW);
    expect(lines.map(line => [line.model, Math.round(line.share * 100), line.limited, lineWords(line, NOW).warn])).toEqual([
      ["Opus 5.5", 28, false, false],
      ["Fable 5.2", 36, false, false],
    ]);
    // The Fable-spent account stands in no Fable line: it reads the open account with the most room. The throttled
    // account stays in the Opus line at its windows' room, since routing keeps it open.
    expect(lines.map(line => line.accounts.map(row => row.account))).toEqual([["e", "c", "d"], ["b", "d"]]);
  });

  it("reads a lone thread on a spent account at the open account with the most room, ties by name", () => {
    const [fable] = runningLines([REAL_KEYS[0]!], new Map([["mac", { snapshot: realShape(NOW) }]]), NOW);
    expect(fable!.accounts.map(row => [row.account, Math.round(row.share * 100)])).toEqual([["d", 93]]);
    const tied = snapshot("claude", { one: { Weekly: 50, Fable: 0 }, zed: { Weekly: 60 }, two: { Weekly: 60 } });
    expect(spendsAt("claude", tied.snapshot.providers.claude, "one", "claude-fable-5-2", NOW)?.account).toBe("two");
  });

  it("moves off an account routing has taken out whole, and off one whose sign-in expired", () => {
    const made = realShape(NOW);
    made.providers.claude.routing!.closed.c = { out: true };
    const opus = (name: string) => spendsAt("claude", made.providers.claude, name, "claude-opus-5-5", NOW);
    expect(opus("c")).toMatchObject({ account: "d", limited: false });
    made.providers.claude.reports.find(r => r.profileName === "b")!.expired = true;
    expect(spendsAt("claude", made.providers.claude, "b", "claude-fable-5-2", NOW)).toMatchObject({ account: "d", limited: false });
  });

  it("keeps a thread of a provider that holds its account on that account, limited when it is", () => {
    const made = emptyAccounts();
    made.providers.antigravity.profiles = ["one", "two"].map(name => ({ name, email: "", createdAt: 1, active: true }));
    made.providers.antigravity.reports = [["one", 100], ["two", 10]].map(([name, used]) => ({
      profileName: name, ok: true, fetchedAt: NOW, windows: [{ label: "5h", usedPercent: used, resetsAt: NOW + HOUR }],
    })) as never;
    expect(spendsAt("antigravity", made.providers.antigravity, "one", "gemini-4-neon", NOW)).toEqual({ account: "one", share: 0, resetsAt: NOW + HOUR, limited: true });
  });

  it("keeps a model limited, in the warning tone, when no account has room for it", () => {
    const made = realShape(NOW);
    const closed = made.providers.claude.routing!.closed;
    for (const name of ["b", "d", "f"]) closed[name] = { models: ["claude-fable-5-2"] };
    const [fable] = runningLines([REAL_KEYS[0]!], new Map([["mac", { snapshot: made }]]), NOW);
    expect(fable).toMatchObject({ model: "Fable 5.2", share: 0, limited: true });
    expect(fable!.accounts.map(row => row.account)).toEqual(["a"]);
    expect(lineWords(fable!, NOW)).toEqual({ words: "resets in 5d", warn: true });
  });

  it("draws nothing for an account no computer has read", () => {
    expect(runningLines([key("box", FABLE, "one")], new Map(), NOW)).toEqual([]);
  });
});

const line = (over: Partial<RunningLine>): RunningLine => ({ provider: "claude", model: "Opus 5.5", accounts: [], share: 0.5, resetsAt: null, limited: false, ...over });

describe("foldLines", () => {
  it("draws up to three, else the two tightest and a count", () => {
    const five = ["a", "b", "c", "d", "e"].map(model => line({ model }));
    expect(foldLines(five.slice(0, 3))).toEqual({ shown: five.slice(0, 3), folded: [] });
    expect(foldLines(five)).toEqual({ shown: five.slice(0, 2), folded: five.slice(2) });
  });
});

describe("lineWords", () => {
  it("says the share left while there is room", () => {
    expect(lineWords(line({ share: 0.62, resetsAt: NOW + HOUR }), NOW)).toEqual({ words: "62% left", warn: false });
  });

  it("says when room comes back, in the warning tone, once the model is low or limited", () => {
    const at = NOW + 2 * HOUR;
    expect(lineWords(line({ share: 0.04, resetsAt: at }), NOW)).toEqual({ words: resetWords(at, NOW), warn: true });
    expect(lineWords(line({ share: 0, limited: true, resetsAt: at }), NOW)).toEqual({ words: resetWords(at, NOW), warn: true });
    expect(lineWords(line({ share: 0.04 }), NOW)).toEqual({ words: "4% left", warn: true });
    expect(lineWords(line({ share: 0, limited: true }), NOW)).toEqual({ words: "Limited", warn: true });
  });

  it("names a reset within a day by the clock and a later one by how far off it is", () => {
    expect(resetWords(NOW + 2 * HOUR, NOW)).toMatch(/^resets \d{1,2}:\d{2} [AP]M$/);
    expect(resetWords(NOW + 72 * HOUR, NOW)).toBe("resets in 3d");
  });
});

it("gives a short word only to the lines whose mark another shown line shares", () => {
  const line = (provider: "claude" | "codex" | "antigravity", model: string) => ({ provider, model });
  expect(shortNames([line("claude", "Fable 5.2"), line("claude", "Opus 5.5"), line("codex", "GPT-6.3 Astra")])).toEqual(["Fable", "Opus", null]);
  expect(shortNames([line("codex", "GPT-6.3 Astra"), line("codex", "GPT-6.2 Sol")])).toEqual(["Astra", "Sol"]);
  // Two names with no word of their own keep the whole name.
  expect(shortNames([line("claude", "Fable 5.2"), line("claude", "Fable 5.1")])).toEqual(["Fable 5.2", "Fable 5.1"]);
  expect(shortNames([line("antigravity", "Gemini 4 Neon")])).toEqual([null]);
});
