// The Masters page's states, for `bun run ui:preview
// src/renderer/src/surfaces/MastersView.preview.tsx#MastersStates` and the dom
// test: made-up masters put through the real rules (src/shared/mastersPage.ts),
// so a picture of the page is a picture of the rows the app would draw. Every
// name here is invented.
import type { ReactNode } from "react";
import { pageRows, type PageNeed, type PageRow } from "@shared/mastersPage";
import { heldOf, type HeldMaster, type MastersState } from "@shared/mastersRules";
import { WorkspaceGlyphView } from "../chrome/WorkspaceGlyph";
import { Laptop, Server } from "../chrome/icons";
import { Button } from "../components/ui/button";
import { tabGroupColor } from "../lib/tabGroups";
import { ProjectMark, type HostFacts, type LineStop, type MastersPageProps } from "./MastersView";

export const FIXTURE_NOW = new Date(2026, 11, 7, 1, 30).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms: number): number => FIXTURE_NOW - ms;

const brief = (id: string, title: string, over: Partial<HeldMaster> = {}): HeldMaster => ({
  id,
  title,
  status: "watching",
  line: null,
  lineAt: null,
  needs: [],
  failedStep: null,
  threads: [{ id: `${id}-t`, title: "A thread", status: "running", host: "box" }],
  failure: null,
  updatedAt: ago(MIN),
  readAt: ago(0),
  ...over,
});
const said = (line: string, minutes: number): Pick<HeldMaster, "line" | "lineAt"> => ({ line, lineAt: ago(minutes * MIN) });
/** When its batch is expected done, as its host shows it: `minutes` from now. */
const due = (minutes: number): Pick<HeldMaster, "eta"> => ({ eta: { at: FIXTURE_NOW + minutes * MIN, low: FIXTURE_NOW + (minutes - 15) * MIN, high: FIXTURE_NOW + (minutes + 45) * MIN, asOf: ago(MIN), basis: { from: "history", samples: 120 } } });

/** Each master's workspace, by id: what this window's own lists would say. */
const WORKSPACE: Record<string, string> = {};
const on = (workspace: string, master: HeldMaster): HeldMaster => ((WORKSPACE[master.id] = workspace), master);

const PHILOSOPHY = on("Docket", brief("dp", "Docket Philosophy", { ...said("A3 is in its last review round and F4 is landing; twenty-one lanes are in.", 4), ...due(100) }));
const IOS = on(
  "Docket",
  brief("ios", "iOS batch 2", {
    ...said("The gate runs on the merged tree. I need the code Apple sent you.", 2),
    needs: [{ id: "n1", title: "Enter Apple's code", detail: "Push notifications, on the Mac", at: ago(3 * MIN) }],
    threads: [
      { id: "ios-a", title: "Home screen", status: "running", host: "box" },
      { id: "ios-b", title: "Pricing survey", status: "waiting", host: "mac" },
    ],
    failedStep: { name: "Screenshot pass", at: ago(8 * MIN) },
  }),
);
const UPDATE = on("cosmicweb", brief("u39", "Update 39 Master", { ...said("Landing the last three lanes, then the gate.", 11) }));
const WORK = on("Docket", brief("ww", "Work workspaces", { status: "paused", threads: [{ id: "ww-a", title: "Faces", status: "paused", host: "box" }], ...said("Paused until the Mac is back; nothing is lost.", 95) }));
const REFS = on(
  "NorthCentralRefs",
  brief("refs", "Mobile follow up", {
    status: "idle",
    threads: [],
    ...said("All six landed and the gate passed.", 130),
    landed: { titles: ["Assignments sheet", "Game day checklist"], count: 6, at: ago(2 * HOUR) },
    updatedAt: ago(2 * HOUR),
    readAt: ago(5 * HOUR),
  }),
);
const RELEASE = on("cosmicweb", brief("train", "Release train", { status: "waiting", ...said("Two of four landed; the gate waits on Watch app.", 6) }));
const WATCH = on("cosmicweb", brief("watch", "Watch app", { parent: "train", needs: [{ id: "n2", title: "Pick one of the three watch faces", at: ago(9 * MIN) }], ...said("Three looks are ready.", 9) }));
const SKY = on("CosmicSky", brief("sky", "SkyV3 Master", { status: "error", failure: { summary: "Personal hit its 5-hour limit", cap: true }, ...said("Porting the island upgrades.", 40) }));
const LIFE = on("LifeOS", brief("life", "LifeOS Master", { ...said("Mail triage is rebuilt; the task merge runs next.", 1) }));
const STATS = on("cosmicweb", brief("stats", "Stats pass", { line: null, lineAt: null, status: "running", threads: [] }));
const STUCK = on("NorthCentralRefs", brief("stuck", "Crew pay", { status: "stopped", threads: [], readAt: ago(10 * MIN), ...said("Exporting the pay sheet.", 190), blocked: { id: "stuck-a", title: "Mileage sheet", why: "interrupted", host: "box" } }));
const BOT = on("BlockBot", brief("bot", "BlockBot Core", { status: "idle", threads: [{ id: "bot-a", title: "Queue", status: "queued", host: "box" }], ...said("Waiting for a free slot under the running cap.", 22) }));
const LONG = on(
  "A workspace whose name runs well past its column",
  brief("long", "A master whose title was written as a whole sentence and runs on past the room the page gives it", {
    ...said("Its status is the longest the host allows, one hundred and forty characters, so that the row shows where a sentence is cut and how it ends.", 3),
  }),
);
const MAC = on("temp-code", brief("mac1", "Updater proof", { ...said("The packaged proof runs on the Mac.", 18), ...due(25) }));

const HOSTS: MastersState["hosts"] = [
  { id: "box", name: "The box", up: true },
  { id: "mac", name: "This Mac", up: true },
];

const stateOf = (masters: { hostId: string; brief: HeldMaster }[], hosts = HOSTS, ready = true): MastersState => ({ hosts, masters, ready });
const onBox = (...briefs: HeldMaster[]) => briefs.map((b) => ({ hostId: "box", brief: b }));

/** Twenty: the eight, then a dozen more at work, each with a status of its own. */
const MORE = [
  ["m01", "Auctions rework", "cosmicweb", "The bid ladder is in; the claim flow is next.", 2],
  ["m02", "Boss fights", "CosmicSky", "Phase two is in review.", 14],
  ["m03", "Crew chat", "NorthCentralRefs", "The export landed and the mileage sheet is in the gate.", 7],
  ["m04", "Deploy drift", "Docket", "Three hosts read behind master; fixing the box first.", 31],
  ["m05", "Enchant port", "CosmicSky", "Forty of sixty enchants are ported.", 5],
  ["m06", "Forms pass", "Docket", "The publish hold is proven; Collect is next.", 9],
  ["m07", "Gang wars", "cosmicweb", "The map vote is built and the gate runs.", 1],
  ["m08", "Hub push", "Docket", "The relay holds a day of pushes now.", 46],
  ["m09", "Island upgrades", "CosmicSky", "Waiting on Boss fights for the loot table.", 12],
  ["m10", "Jersey orders", "Purdue Esports", "The order sheet is drafted for your read.", 3],
  ["m11", "Kit editor", "cosmicweb", "The editor saves; the preview is next.", 20],
  ["m12", "Ledger import", "Docket", "Receipts from October are in.", 64],
] as const;
const DOZEN = MORE.map(([id, title, workspace, line, minutes]) => on(workspace, brief(id, title, { ...said(line, minutes) })));

const TWO = stateOf(onBox(PHILOSOPHY, UPDATE));
/** The same two, the first one's finish an hour and twenty-five minutes later than it first said. */
const LATE = stateOf(onBox({ ...PHILOSOPHY, eta: { ...PHILOSOPHY.eta!, slip: 85 * MIN } }, UPDATE));
const EIGHT = stateOf([...onBox(PHILOSOPHY, IOS, UPDATE, WORK, REFS, RELEASE, WATCH, SKY, STUCK)]);
const TWENTY = stateOf([...onBox(PHILOSOPHY, IOS, UPDATE, WORK, REFS, RELEASE, WATCH, SKY, LIFE, STATS, BOT, ...DOZEN.slice(0, 9)), { hostId: "mac", brief: MAC }]);
const FAR_SUB = on("temp-code", brief("far-sub", "Packaged proof", { parent: "u39", status: "waiting" }));
const DOWN = stateOf([...onBox(IOS, UPDATE), { hostId: "mac", brief: MAC }, { hostId: "mac", brief: FAR_SUB }], [HOSTS[0], { id: "mac", name: "This Mac", up: false }]);
const CUT = stateOf(onBox(LONG, IOS));

const noop = (): void => {};
const hostOf = (state: MastersState) => {
  const facts = new Map<string, HostFacts>(state.hosts.map((h) => [h.id, { name: h.name, down: !h.up }]));
  return (hostId: string): HostFacts => facts.get(hostId) ?? { name: hostId, down: false };
};

/** A workspace's mark as the rail draws it with no logo set: its mascot in its own colour; its host's glyph where the rows span hosts. */
const project = (spans: boolean) => (row: { hostId: string; id: string }): ReactNode => {
  const name = WORKSPACE[row.id];
  if (!name) return null;
  const Host = row.hostId === "mac" ? Laptop : Server;
  return (
    <ProjectMark
      glyph={<WorkspaceGlyphView sources={[]} mascot={{ project: name, name: null, color: tabGroupColor(name) }} className="size-3.5 shrink-0" mascotClassName="size-3 shrink-0" />}
      name={name}
      host={spans ? <Host aria-label={row.hostId === "mac" ? "This Mac" : "The box"} className="size-3 shrink-0" /> : undefined}
    />
  );
};

/** Run again as the page draws it, still. */
const press = (_owner: unknown, need: PageNeed, stop: LineStop): ReactNode =>
  need.step ? (
    <Button variant="secondary" size="xs" data-roving-key={stop.rovingKey} tabIndex={stop.tabIndex} aria-describedby={stop.describedBy} className="h-5 shrink-0" data-run-again>
      Run again
    </Button>
  ) : null;

export const rowsOf = (state: MastersState, now = FIXTURE_NOW): PageRow[] => pageRows(heldOf(state), now);

const props = (state: MastersState): MastersPageProps => ({
  rows: rowsOf(state),
  now: FIXTURE_NOW,
  loading: !state.ready,
  hostOf: hostOf(state),
  project: project(new Set(state.masters.map((m) => m.hostId)).size > 1),
  onOpen: noop,
  press,
});

export type MastersFixture = { name: string; width: number; height: number; props: MastersPageProps };

const fixtures: MastersFixture[] = [
  { name: "Two masters, nothing for him", width: 864, height: 200, props: props(TWO) },
  { name: "Eight: one needs him, a sub-master asks, a limit shows, one is paused, one is stuck, one finished", width: 864, height: 720, props: props(EIGHT) },
  { name: "Twenty, on two hosts", width: 864, height: 1440, props: props(TWENTY) },
  { name: "Eight in the window at its least", width: 400, height: 760, props: props(EIGHT) },
  { name: "A host out of reach: its master as last heard, and its sub-master under a master in reach", width: 864, height: 440, props: props(DOWN) },
  { name: "A title, a status and a workspace that are cut", width: 864, height: 320, props: props(CUT) },
  { name: "A finish that has slipped: how late it is, under the finish", width: 864, height: 220, props: props(LATE) },
  { name: "A finish that has slipped, in the window at its least", width: 400, height: 240, props: props(LATE) },
  { name: "Before any host has answered", width: 864, height: 220, props: props(stateOf([], HOSTS, false)) },
  { name: "No masters at work", width: 864, height: 220, props: props(stateOf([])) },
];

export default fixtures;
export const STATES = { TWO, EIGHT, TWENTY, DOWN, CUT };
