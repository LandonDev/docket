import { coresWords, costWeight, sizeWords } from "@shared/hostLoad";
import type { RunningLine, RunningReport, RunningService, RunningThing } from "@shared/running";
import { heldWords } from "@shared/runningWords";

/**
 * The Running screens' arithmetic, pure (docs/agents/what-is-running.md "The screens"): things grouped under
 * their thread, the totals a head says, and the words of a thread's line. The words of a thing itself come from
 * src/shared/runningWords.ts, as the phone's will.
 */

/** One thread's things on one computer: a line of a master's roll-up or a computer's list. */
export type ThreadGroup = {
  key: string;
  threadId: string;
  hostId: string;
  hostName: string;
  title: string;
  /** Its batch's master's title, where it is one of a batch. */
  batch?: string;
  /** Not at work now: "at rest". */
  resting: boolean;
  cpu: number | null;
  memory: number;
  /** Running things, heaviest first and its agent app last; then ended ones. */
  things: RunningThing[];
  /** A thing of it ended badly: its line says it in red. */
  bad: RunningThing | null;
};

const addCpu = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

/** The threads of the things in some reports, by top-level thread, heaviest first; their thread's own name. */
export function threadGroups(reports: readonly RunningReport[]): ThreadGroup[] {
  const groups = new Map<string, ThreadGroup>();
  for (const report of reports) {
    for (const thing of report.things) {
      const key = `${report.host.id}\0${thing.rootId}`;
      let group = groups.get(key);
      if (!group) {
        const root = report.things.find((t) => t.threadId === thing.rootId) ?? thing;
        group = {
          key,
          threadId: thing.rootId,
          hostId: report.host.id,
          hostName: report.host.name,
          title: root.threadTitle,
          ...(root.batch ? { batch: root.batch } : {}),
          resting: !/^(running|watching|starting)$/.test(root.threadState),
          cpu: null,
          memory: 0,
          things: [],
          bad: null,
        };
        groups.set(key, group);
      }
      group.things.push(thing);
      if (thing.state === "ended") {
        if (thing.ended?.bad && !group.bad) group.bad = thing;
        continue;
      }
      group.cpu = addCpu(group.cpu, thing.cpu);
      group.memory += thing.memory;
    }
  }
  const wholes = reports.reduce((w, r) => ({ cores: w.cores + r.machine.cores, memory: w.memory + r.machine.memTotal }), { cores: 0, memory: 0 });
  return [...groups.values()].sort((a, b) => costWeight(b, wholes) - costWeight(a, wholes) || a.title.localeCompare(b.title));
}

/** A thread's line under its title: its heaviest thing and how many more, "Build and 2 more"; "Agent app alone". */
export function leadWords(things: readonly RunningThing[]): string {
  const running = things.filter((t) => t.state !== "ended" && t.kind !== "agent");
  if (running.length === 0) return things.some((t) => t.kind === "agent" && t.state !== "ended") ? "Agent app alone" : "Nothing running";
  // Each name once: two waits are "Wait", not "Wait, Wait".
  const names = [...new Set(running.map((t) => t.name))];
  return names.length === 1 ? names[0] : names.length === 2 ? `${names[0]}, ${names[1]}` : `${names[0]} and ${names.length - 1} more`;
}

/** The scope's total over some reports: cores, memory, things that are no agent app, threads, computers. */
export function totalOf(reports: readonly RunningReport[]): { cpu: number | null; memory: number; things: number; threads: number; hosts: number } {
  return reports.reduce(
    (sum, r) => ({
      cpu: addCpu(sum.cpu, r.sum.cpu),
      memory: sum.memory + r.sum.memory,
      things: sum.things + r.sum.things,
      threads: sum.threads + r.sum.threads,
      hosts: sum.hosts + (r.sum.threads > 0 ? 1 : 0),
    }),
    { cpu: null as number | null, memory: 0, things: 0, threads: 0, hosts: 0 },
  );
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A batch's head line: "8 things in 5 threads, on 2 computers"; the computers only when more than one. */
export function batchWords(total: ReturnType<typeof totalOf>): string {
  const base = `${count(total.things, "thing", "things")} in ${count(total.threads, "thread", "threads")}`;
  return total.hosts > 1 ? `${base}, on ${total.hosts} computers` : base;
}

/** What is tight on the computer, as the one line over its meters, naming the thing that holds memory when one does. */
export function tightLine(report: Pick<RunningReport, "machine">, threadId?: string): string | null {
  const tight = report.machine.tight;
  if (!tight) return null;
  if (tight.what === "memory") {
    const culprit = tight.culprit;
    if (!culprit) return "Memory nearly full";
    // In the culprit's own thread its thread is the one he is in: the name alone says it.
    const whose = culprit.threadId === threadId ? "" : ` in ${culprit.threadTitle}`;
    return `Memory nearly full: ${culprit.name}${whose} holds ${sizeWords(culprit.memory)}`;
  }
  if (tight.what === "pids") return "Process slots nearly full";
  return tight.what === "load" ? "CPU overloaded" : "CPU full";
}

/** One line for some of Docket's own parts or other programs: their sums. */
export function sumLines(lines: readonly RunningLine[]): { cpu: number | null; memory: number } {
  return lines.reduce((s, l) => ({ cpu: addCpu(s.cpu, l.cpu), memory: s.memory + l.memory }), { cpu: null as number | null, memory: 0 });
}

/** What a computer's services hold together, as their one line says it: "9.8 GB in swap, 1,704 process slots". */
export function servicesHeld(services: readonly RunningService[]): string {
  const sum = (of: "swap" | "slots"): number => services.reduce((all, s) => all + (s.detail[of] ?? 0), 0);
  return heldWords({ swap: sum("swap"), slots: sum("slots") }).join(", ");
}

/** "This thread 11.2 cores" and "This thread 7.8 GB": the scope's share under a meter. */
export const shareWords = (who: string, sum: { cpu: number | null; memory: number }): { cpu: string; memory: string } => ({
  cpu: sum.cpu === null ? `${who}: not measured` : `${who} ${coresWords(sum.cpu)}`,
  memory: `${who} ${sizeWords(sum.memory)}`,
});

/** One line as the order reads it: its key, its tier (a lower tier always stands above), and its cost. */
export type OrderRow = { key: string; tier: number; cpu: number | null; memory: number };

/** A line passes its neighbour only when its weight is this much more, or it is this many cores busier. */
export const ORDER_MARGIN = 0.1;
export const ORDER_CORES = 0.5;

/** Whether `b` outweighs `a` by a clear margin: a tenth more weight, or half a core busier while heavier at all. */
export function clearlyOver(b: OrderRow, a: OrderRow, wholes: { cores: number; memory: number }): boolean {
  const wb = costWeight(b, wholes);
  const wa = costWeight(a, wholes);
  return wb > wa && (wb >= wa * (1 + ORDER_MARGIN) || (b.cpu ?? 0) - (a.cpu ?? 0) >= ORDER_CORES);
}

/**
 * The order to draw some lines in, given the order last drawn: rows hold still. A line keeps its place until its
 * weight passes its neighbour's by a clear margin (`clearlyOver`), so twenty idle lines a few megabytes apart never
 * trade places from one reading to the next. A new line goes in by weight and a gone line leaves. While the pointer
 * or the keyboard is in the list (`frozen`) nothing moves at all: a new line goes last, so no row slides under a
 * hand that is about to press.
 */
export function holdOrder(prev: readonly string[], rows: readonly OrderRow[], wholes: { cores: number; memory: number }, frozen: boolean): string[] {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const order = prev.filter((key) => byKey.has(key));
  const kept = new Set(order);
  const fresh = rows.filter((row) => !kept.has(row.key)).sort((a, b) => a.tier - b.tier || costWeight(b, wholes) - costWeight(a, wholes));
  if (frozen && order.length) return [...order, ...fresh.map((row) => row.key)];
  for (const row of fresh) {
    const at = order.findIndex((key) => {
      const other = byKey.get(key)!;
      return other.tier > row.tier || (other.tier === row.tier && costWeight(other, wholes) < costWeight(row, wholes));
    });
    order.splice(at < 0 ? order.length : at, 0, row.key);
  }
  // Each swap puts a clearly heavier line above a lighter one, so the passes end.
  for (let pass = 0; pass < order.length; pass++) {
    let moved = false;
    for (let i = 0; i + 1 < order.length; i++) {
      const a = byKey.get(order[i])!;
      const b = byKey.get(order[i + 1])!;
      if (b.tier < a.tier || (b.tier === a.tier && clearlyOver(b, a, wholes))) {
        [order[i], order[i + 1]] = [order[i + 1], order[i]];
        moved = true;
      }
    }
    if (!moved) break;
  }
  return order;
}

/** A thing's place among its thread's things: what runs, then the agent app, then what ended. */
export const thingRow = (thing: RunningThing): OrderRow => ({
  key: thing.id,
  tier: thing.state === "ended" ? 2 : thing.kind === "agent" ? 1 : 0,
  cpu: thing.state === "ended" ? null : thing.cpu,
  memory: thing.state === "ended" ? 0 : thing.memory,
});

/** A service's place among the services: what it holds in swap weighs as its memory does. */
export const serviceRow = (service: RunningService): OrderRow => ({ key: service.id, tier: 0, cpu: service.cpu, memory: service.memory + (service.detail.swap ?? 0) });

/** A thread's line's place among the threads. */
export const groupRow = (group: ThreadGroup): OrderRow => ({ key: group.key, tier: 0, cpu: group.cpu, memory: group.memory });

/** Whether the lines are of more than one batch: only then does a line name its batch. Threads of no batch beside
 *  one batch's are not a second batch: naming the one under each of its lines would say the same words down the page. */
export const batchesMixed = (groups: readonly ThreadGroup[]): boolean => new Set(groups.flatMap((group) => (group.batch ? [group.batch] : []))).size > 1;
