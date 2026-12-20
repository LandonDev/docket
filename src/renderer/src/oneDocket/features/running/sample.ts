import type { RunningReport, RunningThing } from "@shared/running";

/** The shape the Running screens' bones are drawn from: a computer with three things of one thread. Never shown as data. */
const GIB = 1024 ** 3;
const thing = (id: string, kind: RunningThing["kind"], name: string, cpu: number, memory: number): RunningThing => ({
  id,
  kind,
  name,
  detail: { head: "bun run build" },
  threadId: "sample",
  rootId: "sample",
  threadTitle: "A thread at work",
  threadState: "running",
  state: "running",
  since: 0,
  cpu,
  memory,
  processes: 1,
  tail: false,
  stop: kind !== "agent",
});

export const SAMPLE_REPORT: RunningReport = {
  at: 0,
  host: { id: "sample", name: "This computer", platform: "linux" },
  complete: true,
  things: [thing("a", "command", "Build", 4, 5 * GIB), thing("b", "server", "Dev server", 0.1, 0.6 * GIB), thing("c", "agent", "Agent app", 0.1, 1.3 * GIB)],
  machine: { cores: 12, cpu: 6, memUsed: 22 * GIB, memTotal: 36 * GIB },
  sum: { cpu: 4.2, memory: 6.9 * GIB, things: 2, threads: 1 },
  docket: [],
  others: [],
};
