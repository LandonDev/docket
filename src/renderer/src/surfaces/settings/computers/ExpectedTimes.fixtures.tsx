// bun run ui:preview src/renderer/src/surfaces/settings/computers/ExpectedTimes.tsx#ExpectedTimesView --shot --fresh
// A computer's Expected times, a table: read (the rows drawn from the box's sample, as bones), the box's reading, a
// model's rows with the host's restarts, every section at once, and nothing kept.
import type { EtaReport } from "@shared/contract-eta";
import { SAMPLE_REPORTS } from "./ExpectedTimes";

const opus = { family: "opus", harness: "claude", words: 2, builds: 5, gave: 4, ratio: 0.7, low: 0.5, high: 3, within: 0.75, corrected: 0.75 };
const span = (make: (days: number) => EtaReport): EtaReport[] => [make(7), make(30)];

/** The box's reading of 2026-12-07: no build gave minutes; the board's 38 runs. */
export const BOX_REPORTS: EtaReport[] = SAMPLE_REPORTS;
/** Opus on Claude Code gave minutes, and the host started 4 times a day. */
export const MODEL_REPORTS: EtaReport[] = span((days) => ({ ...SAMPLE_REPORTS[0], days, own: [opus], bootsPerDay: 4 }));
/** Two models, one that restates, the percent scored, and a window (the 7 days) with less than the 30. */
const gpt = { family: "gpt", harness: "codex", words: 3, builds: 9, gave: 0, ratio: null, low: null, high: null, within: null, corrected: null };
const restate = [
  { family: "opus", harness: "claude", asked: 3, answered: 2, builds: 5, restated: 2, judged: 2, before: 12 * 60_000, after: 5 * 60_000 },
  { family: "gpt", harness: "codex", asked: 4, answered: 0, builds: 9, restated: 0, judged: 0, before: null, after: null },
];
const marks = [
  { said: 25, looks: 120, truth: 20, low: 10, high: 45 },
  { said: 50, looks: 160, truth: 55, low: 25, high: 85 },
  { said: 75, looks: 132, truth: 70, low: 40, high: 95 },
];
export const FULL_REPORTS: EtaReport[] = [
  { ...SAMPLE_REPORTS[0], days: 7, own: [opus], bootsPerDay: 4, restate: [restate[0]], percent: { runs: 3, looks: 9, miss: 16, marks: [] } },
  { ...SAMPLE_REPORTS[0], days: 30, own: [{ ...opus, builds: 14, gave: 11, ratio: 1.4, low: 0.6, high: 3.2, within: 0.8, corrected: 0.9 }, gpt], bootsPerDay: 2.5, restate, percent: { runs: 18, looks: 412, miss: 13, marks } },
];
/** Nothing kept over either span. */
export const NOTHING_REPORTS: EtaReport[] = span((days) => ({ days, own: [], board: null, bootsPerDay: null }));

const score = (miss: number, withinTen: number, onTime: number) => ({ miss, withinTen, onTime });
export const ACCURACY_REPORTS = span((days) => ({
  ...SAMPLE_REPORTS[0], days,
  accuracy: [
    { scope: "board", finishes: days === 7 ? 490 : 760, first: score(24.1, 0.23, 0.59), half: score(10, 0.5, 0.49), last: score(11.9, 0.47, 0.89), marks: [] },
    { scope: "threads", finishes: 0, marks: [{ point: 50, runs: 245, displayed: 0, miss: 12 }] },
    { scope: "agents", finishes: 0, marks: [{ point: 50, runs: 105, displayed: 0, miss: 11 }] },
    { scope: "threads", family: "gpt", tier: "high/gpt-6.3-astra", finishes: 10, first: score(2.7, 1, 0.3), half: score(2.2, 1, 0.3), last: score(2.5, 1, 0.5), marks: [] },
  ],
}));

export const ExpectedTimesViewFixtures: { name: string; props: { reports: EtaReport[] | null } }[] = [
  { name: "accuracy by run", props: { reports: ACCURACY_REPORTS } },
  { name: "the box's reading", props: { reports: BOX_REPORTS } },
  { name: "a model's minutes and the host's restarts", props: { reports: MODEL_REPORTS } },
  { name: "two models, minutes kept true, the percent, and a week with less than the month", props: { reports: FULL_REPORTS } },
  { name: "nothing kept", props: { reports: NOTHING_REPORTS } },
  { name: "read: the lines drawn as bones", props: { reports: null } },
];
