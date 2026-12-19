// Made-up tests, results and findings for the looks. Nothing here is read by the app.

export type Kind = "web" | "minecraft" | "answer" | "review" | "research" | "plan";
export const KINDS: readonly Kind[] = ["web", "minecraft", "answer", "review", "research", "plan"];
export const KIND_WORD: Record<Kind, string> = {
  web: "Web screen",
  minecraft: "Minecraft feature",
  answer: "Written answer",
  review: "Review",
  research: "Research",
  plan: "Plan",
};

export type ModelId = "fable" | "opus" | "astra" | "wonder" | "neon" | "ember";
export const MODELS: Record<ModelId, { provider: string; model: string; name: string }> = {
  fable: { provider: "claude", model: "claude-fable-5-2", name: "Fable 5.2" },
  opus: { provider: "claude", model: "claude-opus-5-5", name: "Opus 5.5" },
  astra: { provider: "codex", model: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
  wonder: { provider: "muse", model: "muse-wonder-1.0", name: "Muse Wonder 1.0" },
  neon: { provider: "antigravity", model: "gemini-4-neon", name: "Gemini 4 Neon" },
  ember: { provider: "muse", model: "muse-ember-1.1", name: "Muse Ember 1.1" },
};
export const SUITE: readonly ModelId[] = ["fable", "opus", "astra", "wonder", "neon", "ember"];

export type Letter = "A" | "B" | "C" | "D";
export const LETTERS: readonly Letter[] = ["A", "B", "C", "D"];

/** What one model made, behind its letter. `rank` is his: equal numbers are a tie. */
export type Attempt = {
  letter: Letter;
  model: ModelId;
  state: "working" | "done" | "failed" | "queued";
  /** What it is doing, or why it failed. */
  line?: string;
  minutes: number;
  cost: number;
  rank?: number;
};

export type Test = {
  id: string;
  title: string;
  kind: Kind;
  workspace: string;
  from: string;
  state: "judge" | "running" | "judged";
  attempts: Attempt[];
  reason?: string;
  day: string;
};

const a = (letter: Letter, model: ModelId, minutes: number, cost: number, rank?: number, rest: Partial<Attempt> = {}): Attempt => ({
  letter, model, minutes, cost, rank, state: "done", ...rest,
});

export const TESTS: Test[] = [
  {
    id: "pricing", title: "Pricing page for the seed shop", kind: "web", workspace: "Seed shop", from: "Seed shop site, at Add the cart drawer", state: "judge", day: "Today",
    attempts: [a("A", "opus", 9, 2.1, 2), a("B", "astra", 6, 0.4), a("C", "fable", 11, 3.2, 1), a("D", "wonder", 7, 0.9)],
    reason: "C gets the spacing and the one clear button right. A is close but explains too much.",
  },
  {
    id: "auction", title: "Auction house menu", kind: "minecraft", workspace: "Orchard SMP", from: "Orchard plugin, at Split the shop service", state: "judge", day: "Today",
    attempts: [a("A", "astra", 14, 0.7, 1), a("B", "fable", 19, 4.6, 1), a("C", "neon", 12, 1.2), a("D", "opus", 16, 3.1, 3)],
  },
  {
    id: "refund", title: "Reply to a refund request", kind: "answer", workspace: "Seed shop", from: "Nothing", state: "judge", day: "Today",
    attempts: [a("A", "fable", 1, 0.2), a("B", "wonder", 1, 0.1), a("C", "opus", 1, 0.2), a("D", "astra", 1, 0.1)],
  },
  {
    id: "checkout", title: "Review the checkout change", kind: "review", workspace: "Seed shop", from: "Seed shop site, at Charge on dispatch", state: "judge", day: "Today",
    attempts: [a("A", "neon", 5, 0.6), a("B", "opus", 7, 1.4), a("C", "astra", 4, 0.3), a("D", "fable", 0, 0, undefined, { state: "failed", line: "Stopped at its usage limit" })],
  },
  {
    id: "maps", title: "Compare three map libraries", kind: "research", workspace: "Museum", from: "Nothing", state: "judge", day: "Yesterday",
    attempts: [a("A", "opus", 12, 2.2), a("B", "neon", 8, 0.9), a("C", "fable", 15, 3.8)],
  },
  {
    id: "ticketing", title: "Plan the ticketing move", kind: "plan", workspace: "Museum", from: "Museum kiosk, at Read tickets offline", state: "judge", day: "Yesterday",
    attempts: [a("A", "fable", 18, 4.1), a("B", "astra", 9, 0.5), a("C", "opus", 14, 2.9)],
  },
  {
    id: "orders", title: "Empty state for the order list", kind: "web", workspace: "Seed shop", from: "Seed shop site, at Add the cart drawer", state: "judge", day: "Yesterday",
    attempts: [a("A", "wonder", 5, 0.6), a("B", "fable", 8, 2.2), a("C", "astra", 4, 0.3), a("D", "opus", 7, 1.6)],
  },
  {
    id: "growth", title: "Crop growth boost item", kind: "minecraft", workspace: "Orchard SMP", from: "Orchard plugin, at Split the shop service", state: "judge", day: "Yesterday",
    attempts: [a("A", "opus", 17, 3.3), a("B", "astra", 11, 0.6), a("C", "fable", 21, 5.0)],
  },
  {
    id: "watering", title: "Explain the watering schedule", kind: "answer", workspace: "Garden", from: "2 files", state: "judge", day: "Dec 17",
    attempts: [a("A", "astra", 1, 0.1), a("B", "opus", 2, 0.3), a("C", "fable", 2, 0.3), a("D", "neon", 1, 0.1)],
  },
  {
    id: "reset", title: "Review the island reset code", kind: "review", workspace: "Orchard SMP", from: "Orchard plugin, at Reset islands nightly", state: "judge", day: "Dec 17",
    attempts: [a("A", "fable", 9, 2.4), a("B", "astra", 5, 0.4), a("C", "opus", 8, 1.7)],
  },
  {
    id: "spring", title: "Find why spring orders dropped", kind: "research", workspace: "Seed shop", from: "3 files", state: "judge", day: "Dec 16",
    attempts: [a("A", "neon", 10, 1.1), a("B", "fable", 16, 4.0), a("C", "opus", 13, 2.5), a("D", "astra", 7, 0.5)],
  },
  {
    id: "audio", title: "Plan the gallery audio guide", kind: "plan", workspace: "Museum", from: "Nothing", state: "judge", day: "Dec 16",
    attempts: [a("A", "opus", 12, 2.6), a("B", "fable", 15, 3.7), a("C", "wonder", 8, 1.0)],
  },
  {
    id: "kiosk", title: "Yearly plans page", kind: "web", workspace: "Seed shop", from: "Seed shop site, at Add the cart drawer", state: "running", day: "Today",
    attempts: [
      a("A", "fable", 8, 2.3),
      a("B", "astra", 6, 0.4, undefined, { state: "working", line: "Running the checks" }),
      a("C", "neon", 3, 0.2, undefined, { state: "failed", line: "The build did not start" }),
      a("D", "opus", 0, 0, undefined, { state: "queued", line: "Waiting for room" }),
    ],
  },
  {
    id: "chest", title: "Daily reward chest", kind: "minecraft", workspace: "Orchard SMP", from: "Orchard plugin, at Add the rank ladder", state: "judged", day: "Dec 15",
    attempts: [a("A", "fable", 20, 4.8, 2), a("B", "astra", 12, 0.6, 1), a("C", "opus", 15, 3.0, 3)],
    reason: "B follows the plugin's own service pattern and the menu matches the rest. A works but invents a second scheduler.",
  },
  {
    id: "label", title: "Exhibit label copy", kind: "answer", workspace: "Museum", from: "Nothing", state: "judged", day: "Dec 14",
    attempts: [a("A", "opus", 1, 0.2, 2), a("B", "fable", 1, 0.2, 1), a("C", "astra", 1, 0.1, 3)],
    reason: "B is the only one that sounds like a person wrote it.",
  },
  {
    id: "welcome", title: "Welcome mail for new growers", kind: "answer", workspace: "Seed shop", from: "Nothing", state: "judged", day: "Dec 13",
    attempts: [a("A", "fable", 1, 0.2, 1), a("B", "opus", 1, 0.2, 1), a("C", "wonder", 1, 0.1, 3)],
    reason: "A and B are both good and I could not split them. C is stiff.",
  },
  {
    id: "drawer", title: "Cart drawer", kind: "web", workspace: "Seed shop", from: "Seed shop site, at Add the cart drawer", state: "judged", day: "Dec 18",
    attempts: [a("A", "astra", 6, 0.4, 3), a("B", "fable", 10, 2.9, 1), a("C", "opus", 8, 1.9, 2)],
    reason: "B keeps the drawer open while a count changes and the total never jumps.",
  },
  {
    id: "hours", title: "Opening hours banner", kind: "web", workspace: "Museum", from: "Museum kiosk, at Read tickets offline", state: "judged", day: "Dec 10",
    attempts: [a("A", "opus", 5, 1.1, 1), a("B", "fable", 6, 1.8, 2), a("C", "wonder", 4, 0.5, 3)],
    reason: "A is one line and says the hours. B added a countdown nobody asked for.",
  },
  {
    id: "ladder", title: "Rank ladder command", kind: "minecraft", workspace: "Orchard SMP", from: "Orchard plugin, at Add the rank ladder", state: "judged", day: "Dec 11",
    attempts: [a("A", "astra", 9, 0.5, 1), a("B", "opus", 13, 2.4, 2), a("C", "neon", 10, 1.0, 3)],
    reason: "A reuses the command framework. C registers the command by hand.",
  },
  {
    id: "drift", title: "Review the stock count fix", kind: "review", workspace: "Seed shop", from: "Seed shop site, at Count stock nightly", state: "judged", day: "Dec 12",
    attempts: [a("A", "opus", 6, 1.3, 1), a("B", "astra", 4, 0.3, 2), a("C", "fable", 7, 2.0, 3)],
    reason: "A found the race in the nightly job. B found a different, smaller one.",
  },
  {
    id: "vendors", title: "Compare three ticket vendors", kind: "research", workspace: "Museum", from: "Nothing", state: "judged", day: "Dec 9",
    attempts: [a("A", "neon", 9, 1.0, 1), a("B", "opus", 12, 2.3, 2), a("C", "astra", 6, 0.4, 3)],
    reason: "A read the actual price pages. C guessed.",
  },
  {
    id: "sync", title: "Plan the offline sync", kind: "plan", workspace: "Museum", from: "Museum kiosk, at Read tickets offline", state: "judged", day: "Dec 11",
    attempts: [a("A", "fable", 16, 3.9, 1), a("B", "opus", 13, 2.7, 2), a("C", "astra", 8, 0.5, 3)],
    reason: "A names the long pole and puts it first.",
  },
];

export const testOf = (id: string): Test => TESTS.find((test) => test.id === id) ?? TESTS[0];
export const toJudge = TESTS.filter((test) => test.state === "judge");
export const running = TESTS.filter((test) => test.state === "running");
export const judged = TESTS.filter((test) => test.state === "judged");

/** The runbook: one finding per kind, his words beside what his rankings say. */
export type Finding = {
  kind: Kind;
  best: ModelId;
  /** Wins of judged tests, by model, most first. */
  wins: [ModelId, number][];
  judged: number;
  words: string;
  /** The day he last changed the words or judged a test of this kind. */
  day: string;
};

export const RUNBOOK: Finding[] = [
  { kind: "web", best: "fable", judged: 9, day: "Dec 18", wins: [["fable", 6], ["opus", 2], ["astra", 1], ["wonder", 0]], words: "Fable gets spacing and hierarchy right without being told. Opus is close but over-explains in the screen's words. Astra works and looks generic." },
  { kind: "minecraft", best: "astra", judged: 6, day: "Dec 15", wins: [["astra", 4], ["fable", 2], ["opus", 0], ["neon", 0]], words: "Astra follows the plugin's own patterns and is fast. Use Fable when the feature needs new architecture." },
  { kind: "answer", best: "fable", judged: 8, day: "Dec 14", wins: [["fable", 4], ["opus", 3], ["astra", 1], ["wonder", 0]], words: "Fable and Opus are near even. Fable sounds more like a person." },
  { kind: "review", best: "opus", judged: 7, day: "Dec 12", wins: [["opus", 5], ["fable", 2], ["astra", 0], ["neon", 0]], words: "Opus finds the real bug and says less. Astra as a second opinion: it catches different things." },
  { kind: "research", best: "opus", judged: 4, day: "Dec 9", wins: [["opus", 2], ["neon", 1], ["fable", 1], ["astra", 0]], words: "Too few judged to call. Neon is good value when the sources are public." },
  { kind: "plan", best: "fable", judged: 5, day: "Dec 11", wins: [["fable", 4], ["opus", 1], ["astra", 0], ["wonder", 0]], words: "Fable for anything that spans computers. Astra plans are thin." },
];
export const findingOf = (kind: Kind): Finding => RUNBOOK.find((row) => row.kind === kind) ?? RUNBOOK[0];

/** What is limited or new right now: each a model and one sentence. */
export const RIGHT_NOW: { model: ModelId; line: string; tone?: "warning" }[] = [
  { model: "fable", line: "12% left, resets 3:10 PM", tone: "warning" },
  { model: "neon", line: "Runs on the box only" },
  { model: "ember", line: "New Dec 17, judged on 1 of 16 tests" },
];

/** Findings over time, newest first. */
export const LOG: { day: string; kind: Kind | null; line: string }[] = [
  { day: "Dec 18", kind: "web", line: "Fable 5.2 took the lead from Opus 5.5 after three wins in a row." },
  { day: "Dec 17", kind: null, line: "Muse Ember 1.1 joined the suite. 15 tests have not run on it." },
  { day: "Dec 15", kind: "minecraft", line: "GPT-6.3 Astra won Daily reward chest. You wrote: follows the plugin's own service pattern." },
  { day: "Dec 12", kind: "review", line: "You changed the words: Astra as a second opinion." },
  { day: "Dec 9", kind: "research", line: "Gemini 4 Neon won its first test, Compare three ticket vendors." },
];

export const money = (cost: number): string => (cost ? `$${cost.toFixed(2)}` : "");
export const mins = (minutes: number): string => (minutes ? `${minutes} min` : "");
