// The Load page's states, for `bun run ui:preview
// src/renderer/src/surfaces/LoadView.preview.tsx#LoadStates` and the dom test:
// made-up computers, with the box as it stood on the night this page was
// asked for. Every thread's name here is invented.
import { costWeight, memoryWhole, type HostLoad } from "@shared/hostLoad";
import type { LoadHost, LoadPageProps } from "./LoadView";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** A load as the host sends it: its costs, threads and batches worst first by the host's own weight. */
const sent = (load: HostLoad): HostLoad => {
  const whole = memoryWhole(load);
  const wholes = { cores: load.machine.cores, memory: whole.total };
  const worst = <T extends { cpu: number | null; memory: number }>(list: T[]): T[] => [...list].sort((a, b) => costWeight(b, wholes) - costWeight(a, wholes));
  return { ...load, costs: worst(load.costs), threads: worst(load.threads), batches: worst(load.batches) };
};

/** The box, tight: the slice at 84 of 90 GB and the load average twice its cores. */
export const BOX_TIGHT: HostLoad = sent({
  at: 1,
  platform: "linux",
  machine: { cores: 32, load: 71.4, cpu: 30.6, memory: { total: 123 * GB, used: 92 * GB } },
  limit: { name: "agents.slice", memory: { used: 84 * GB, max: 90 * GB }, pids: { used: 6_574, max: 16_000 } },
  docket: { cpu: 27.9, memory: 81 * GB },
  breakdown: true,
  parts: [],
  costs: [
    { name: "Windows VM", kind: "vm", cpu: 1.4, memory: 12.2 * GB },
    { name: "Java build", kind: "job", cpu: 9.8, memory: 16 * GB, threadId: "t-mine", threadTitle: "Fix the mine reset timer", batch: "Cosmic bugs, week 49" },
    { name: "MCP servers", kind: "helper", cpu: 0.1, memory: 14 * GB, threads: 33 },
    { name: "Work's Windows VM", kind: "vm", cpu: 0.6, memory: 11.8 * GB },
    { name: "Agent apps", kind: "harness", cpu: 2.2, memory: 9.5 * GB, threads: 33 },
    { name: "Typecheck", kind: "job", cpu: 7.4, memory: 4.4 * GB, threadId: "t-b3", threadTitle: "DP B3 See and cut what Docket costs a computer", batch: "Docket Philosophy" },
    { name: "Typecheck", kind: "job", cpu: 5.9, memory: 4.2 * GB, threadId: "t-g1", threadTitle: "DP G1 Grounded text on the batch's other screens", batch: "Docket Philosophy" },
    { name: "File cache", kind: "cache", cpu: null, memory: 5.1 * GB },
    { name: "Other programs", kind: "other", cpu: null, memory: 3 * GB },
    { name: "Docket itself", kind: "docket", cpu: 0.5, memory: 2.6 * GB },
    { name: "Tests", kind: "job", cpu: 0, memory: 1.2 * GB, threadId: "t-p2", threadTitle: "DP P2 Phone: updates, times and busy threads", batch: "Docket Philosophy" },
  ],
  threads: [
    { threadId: "t-mine", title: "Fix the mine reset timer", masterId: "m-cosmic", batch: "Cosmic bugs, week 49", cpu: 9.9, memory: 16.7 * GB },
    { threadId: "t-b3", title: "DP B3 See and cut what Docket costs a computer", masterId: "m-dp", batch: "Docket Philosophy", cpu: 7.5, memory: 5.1 * GB },
    { threadId: "t-g1", title: "DP G1 Grounded text on the batch's other screens", masterId: "m-dp", batch: "Docket Philosophy", cpu: 6, memory: 4.9 * GB },
    { threadId: "t-p2", title: "DP P2 Phone: updates, times and busy threads", masterId: "m-dp", batch: "Docket Philosophy", cpu: 0.1, memory: 1.9 * GB },
    { threadId: "m-dp", title: "Docket Philosophy", cpu: 0.2, memory: 720 * MB },
    { threadId: "t-chat", title: "Why is the box slow tonight", cpu: 0, memory: 690 * MB },
  ],
  batches: [
    { masterId: "m-cosmic", title: "Cosmic bugs, week 49", threads: 3, cpu: 10.4, memory: 18.9 * GB },
    { masterId: "m-dp", title: "Docket Philosophy", threads: 24, cpu: 14.8, memory: 31.2 * GB },
  ],
});

/** The same box on a quiet afternoon. */
export const BOX_CALM: HostLoad = sent({
  ...BOX_TIGHT,
  machine: { cores: 32, load: 3.2, cpu: 2.9, memory: { total: 123 * GB, used: 31 * GB } },
  limit: { name: "agents.slice", memory: { used: 27 * GB, max: 90 * GB }, pids: { used: 1_910, max: 16_000 } },
  docket: { cpu: 2.1, memory: 24 * GB },
  breakdown: true,
  costs: [
    { name: "Work's Windows VM", kind: "vm", cpu: 0.3, memory: 11.8 * GB },
    { name: "Agent apps", kind: "harness", cpu: 0.4, memory: 2.3 * GB, threads: 8 },
    { name: "File cache", kind: "cache", cpu: null, memory: 6.4 * GB },
    { name: "Docket itself", kind: "docket", cpu: 0.2, memory: 2.1 * GB },
    { name: "Tests", kind: "job", cpu: 1.2, memory: 1.1 * GB, threadId: "t-b3", threadTitle: "DP B3 See and cut what Docket costs a computer", batch: "Docket Philosophy" },
    { name: "Other programs", kind: "other", cpu: null, memory: 3 * GB },
  ],
  threads: BOX_TIGHT.threads.slice(1, 3),
  batches: [{ masterId: "m-dp", title: "Docket Philosophy", threads: 8, cpu: 1.8, memory: 4.6 * GB }],
});

/** This Mac, calm: no limit, what is not Docket's by program. */
export const MAC_CALM: HostLoad = sent({
  at: 1,
  platform: "darwin",
  machine: { cores: 16, load: 2.8, cpu: 1.9, memory: { total: 64 * GB, used: 27 * GB } },
  limit: null,
  docket: { cpu: 0.6, memory: 4.9 * GB },
  breakdown: true,
  parts: [],
  costs: [
    { name: "Xcode", kind: "other", cpu: 0.4, memory: 6.2 * GB },
    { name: "Docket itself", kind: "docket", cpu: 0.3, memory: 2.4 * GB },
    { name: "Simulator", kind: "other", cpu: 0.2, memory: 2.2 * GB },
    { name: "Agent apps", kind: "harness", cpu: 0.2, memory: 1.2 * GB, threads: 2 },
    { name: "MCP servers", kind: "helper", cpu: 0, memory: 1.3 * GB, threads: 2 },
    { name: "Safari", kind: "other", cpu: 0.1, memory: 1.8 * GB },
  ],
  threads: [
    { threadId: "t-mac", title: "Run the phone proof on the simulator", cpu: 0.2, memory: 1.1 * GB },
    { threadId: "t-mac2", title: "Check the Mac menu bar item", cpu: 0, memory: 400 * MB },
  ],
  batches: [],
});

/** A PC: no load average, and no CPU clock per process. */
export const PC: HostLoad = sent({
  at: 1,
  platform: "win32",
  machine: { cores: 12, load: null, cpu: 1.1, memory: { total: 32 * GB, used: 13 * GB } },
  limit: null,
  docket: { cpu: null, memory: 1.4 * GB },
  breakdown: true,
  parts: [],
  costs: [
    { name: "Docket itself", kind: "docket", cpu: null, memory: 900 * MB },
    { name: "Agent apps", kind: "harness", cpu: null, memory: 480 * MB, threads: 1 },
    { name: "EXCEL.EXE", kind: "other", cpu: null, memory: 610 * MB },
  ],
  threads: [{ threadId: "t-pc", title: "Fill the budget sheet from the receipts", cpu: null, memory: 520 * MB }],
  batches: [],
});

const MAC: LoadHost["name"] = { name: "MacBook Pro", own: true };
const BOX: LoadHost["name"] = { name: "The box", own: false };
const noop = (): void => {};
const page = (hosts: LoadHost[], show: LoadPageProps["show"] = "costs"): LoadPageProps => ({ hosts, show, onShow: noop, onOpenThread: noop });

export type LoadFixture = { name: string; width: number; height: number; props: LoadPageProps };

const fixtures: LoadFixture[] = [
  { name: "A calm computer", width: 864, height: 520, props: page([{ id: "local", name: MAC, state: "ok", load: MAC_CALM }]) },
  { name: "A tight computer: memory nearly full and the CPU overloaded", width: 864, height: 620, props: page([{ id: "box", name: BOX, state: "ok", load: BOX_TIGHT }]) },
  {
    name: "Three computers, one out of reach",
    width: 864,
    height: 1280,
    props: page([
      { id: "local", name: MAC, state: "ok", load: MAC_CALM },
      { id: "box", name: BOX, state: "ok", load: BOX_CALM },
      { id: "pc", name: { name: "PURDUE-LT", own: false }, state: "out" },
    ]),
  },
  {
    name: "Three computers, by thread",
    width: 864,
    height: 1100,
    props: page(
      [
        { id: "local", name: MAC, state: "ok", load: MAC_CALM },
        { id: "box", name: BOX, state: "ok", load: BOX_TIGHT },
        { id: "pc", name: { name: "PURDUE-LT", own: false }, state: "ok", load: PC },
      ],
      "threads",
    ),
  },
  { name: "The tight computer, by batch", width: 864, height: 420, props: page([{ id: "box", name: BOX, state: "ok", load: BOX_TIGHT }], "batches") },
  { name: "The tight computer in the window at its least", width: 400, height: 760, props: page([{ id: "box", name: BOX, state: "ok", load: BOX_TIGHT }]) },
  {
    name: "A computer whose processes could not be read, one on an older Docket, and one that did not answer",
    width: 864,
    height: 460,
    props: page([
      { id: "local", name: MAC, state: "ok", load: { ...MAC_CALM, docket: { cpu: null, memory: null }, breakdown: false, costs: [], threads: [] } },
      { id: "box", name: BOX, state: "old" },
      { id: "pc", name: { name: "PURDUE-LT", own: false }, state: "silent" },
    ]),
  },
  { name: "Before any computer has answered", width: 864, height: 420, props: page([{ id: "local", name: MAC, state: "waiting" }, { id: "box", name: BOX, state: "waiting" }]) },
  { name: "One computer answered, the other still on its way, each in its own place", width: 864, height: 760, props: page([{ id: "local", name: MAC, state: "ok", load: MAC_CALM }, { id: "box", name: BOX, state: "waiting" }]) },
];

export default fixtures;
