// bun run ui:preview src/renderer/src/surfaces/settings/computers/ExpectedTimes.tsx#ExpectedTimesView --shot --fresh
// A computer's Expected times: read (the lines drawn from the box's sample, as bones), the box's reading, a model's
// line with the host's restarts, and nothing kept.
import type { EtaReport } from "@shared/contract-eta";
import { SAMPLE_REPORTS } from "./ExpectedTimes";

const opus = { family: "opus", harness: "claude", words: 2, builds: 5, gave: 4, ratio: 0.7, low: 0.5, high: 3, within: 0.75, corrected: 0.75 };
const span = (make: (days: number) => EtaReport): EtaReport[] => [make(7), make(30)];

/** The box's reading of 2026-12-07: no build gave minutes; the board's 38 runs. */
export const BOX_REPORTS: EtaReport[] = SAMPLE_REPORTS;
/** Opus on Claude Code gave minutes, and the host started 4 times a day. */
export const MODEL_REPORTS: EtaReport[] = span((days) => ({ ...SAMPLE_REPORTS[0], days, own: [opus], bootsPerDay: 4 }));
/** Nothing kept over either span. */
export const NOTHING_REPORTS: EtaReport[] = span((days) => ({ days, own: [], board: null, bootsPerDay: null }));

export const ExpectedTimesViewFixtures: { name: string; props: { reports: EtaReport[] | null } }[] = [
  { name: "the box's reading", props: { reports: BOX_REPORTS } },
  { name: "a model's minutes and the host's restarts", props: { reports: MODEL_REPORTS } },
  { name: "nothing kept", props: { reports: NOTHING_REPORTS } },
  { name: "read: the lines drawn as bones", props: { reports: null } },
];
