import type { ComponentType } from "react";
import type { OutboxItem } from "@shared/contract-work-outbox";
import { X } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { registry, type Link } from "../../lib/connection";
import { workPlaceRow } from "../../lib/workPlaces";
import { Calendar, Mail } from "../icons";
import { source as messages, waitingRows as chatRows } from "../messages/today";
import { owedRows, source as money } from "../money/today";
import { attentionRows, source as meet } from "../meet/today";
import type { HostItem } from "../outbox/store";
import { PlaceFrame } from "../places/WorkPlacePage";
import { readyRow } from "../review/today";
import { dueRows } from "./due";
import { HeldSheetBody } from "./HeldSheet";
import { page, type Fed, type Folds, type LifeosReach } from "./model";
import { TIMED_OUT } from "./read";
import { TodayPageView } from "./TodayView";
import type { TodayAnswer, TodayRow, TodaySection, TodayWorkspace } from "./types";

/**
 * Today, still, for `bun run ui:preview
 * src/renderer/src/work/today/TodayView.preview.tsx#TodayPreview --shot`:
 * the place's frame around the real page, drawn from made-up rows through
 * the real model. Every name here is invented. Rendered by nothing in the app.
 */

const noop = (): void => {};
const glyph = (Glyph: ComponentType<{ className?: string }>): TodayRow["lead"] => ({ kind: "glyph", glyph: Glyph });
const tick: TodayRow["lead"] = { kind: "tick", label: "Mark done", run: async () => {} };
const row = (key: string, section: string, sector: TodayRow["sector"], title: string, more: Partial<TodayRow> = {}): TodayRow => ({ key, section, sector, title, open: noop, ...more });

const HELD: TodaySection = { id: "held", title: "Waiting on you", order: 10, empty: "Nothing waits on your press", fold: 5, bones: "lines" };
const MEETINGS: TodaySection = { id: "meetings", title: "Meetings", order: 20, empty: "No meetings today", lifeos: true, bones: "lines" };
const DUE: TodaySection = { id: "due", title: "Due", order: 30, empty: "Nothing due today", fold: 7, lifeos: true, bones: "tick" };
const WAITING: TodaySection = { id: "waiting", title: "Waiting on others", order: 40, empty: "No one owes you a reply", fold: 5, lifeos: true, bones: "lines" };

const HELD_ROWS = [
  // Oldest first, each with when it was held as a time that names its day (outbox/when.ts `heldWhen`).
  row("held:3", "held", "unify", "Send invoice 1042 to Northfield Parks", { detail: "November hosting", when: "Sun 4:12 PM", lead: glyph(Mail), at: 1 }),
  row("held:2", "held", "ref", "Accept Crew meeting", { detail: "Thu 6:30 PM, Harrison High School", when: "7:40 AM", lead: glyph(Calendar), at: 2 }),
  row("held:1", "held", "purdue", "Reply to Dana Reyes", { detail: "Spring budget, second draft", when: "7:42 AM", lead: glyph(Mail), at: 3 }),
];
const MEETING_ROWS = [
  row("event:0", "meetings", "cosmic", "Standup", { when: "8:30 AM", past: true, at: 1 }),
  row("event:00", "meetings", "hypixel", "Render review", { when: "9:00 AM", past: true, at: 2 }),
  row("event:1", "meetings", "purdue", "Staff sync", { detail: "CoRec 2212, with Dana Reyes", when: "10:30 AM", whenLine: "in 25 min", at: 3, acts: [{ label: "Prepare", run: noop }] }),
  row("event:2", "meetings", "hypixel", "Thumbnail review", { detail: "Overlaps Staff sync", detailLate: true, detailTone: "warning", detailAfter: "Studio B, with Priya Nair", when: "10:45 AM", at: 4, acts: [{ label: "Resolve", run: noop }, { label: "Prepare", run: noop }] }),
  row("event:3", "meetings", "ref", "JV basketball, Harrison at West Lafayette", { detail: "Harrison High School", when: "6:00 PM", whenLine: "Leave 5:10 PM", at: 5, acts: [{ label: "Prepare", run: noop }] }),
];
const DUE_ROWS = [
  row("task:1", "due", "ref", "Renew arbiter registration", { when: "Nov 21", late: true, lead: tick, at: 1, acts: [{ label: "Tomorrow", run: noop }] }),
  row("task:2", "due", "cosmic", "Post patch notes for 3.8", { lead: tick, at: 2, acts: [{ label: "Tomorrow", run: noop }] }),
  // A task of a project, built by Due's own rule: the project on its second line, and Open project.
  { ...dueRows([{ _id: "3", title: "Order jerseys for the spring roster", sector: "purdue", status: "todo", dueAt: new Date(2026, 10, 23, 15).getTime(), dueTimed: true, projectId: "lp1" }], new Date(2026, 10, 23, 12).getTime(), { workspaceOf: (sector) => ({ environmentId: "box", workspaceId: `box-${sector}`, sector, name: "Purdue Esports", path: `/w/${sector}`, open: true }), open: noop, done: async () => {}, tomorrow: async () => {}, projectOf: () => ({ _id: "lp1", name: "Spring LAN" }), openProject: noop })[0]!, lead: tick, at: 3 },
  ...Array.from({ length: 8 }, (_, i) => row(`task:${i + 4}`, "due", (["life", "unify", "hypixel", "purdue"] as const)[i % 4]!, ["Book the dentist", "Send the hosting report", "Trim the trailer cut", "Confirm the spring bracket", "Renew the domain", "File mileage", "Reply to the sponsor", "Pick up the van keys"][i]!, { lead: tick, at: i + 4 })),
];
const WAITING_ROWS = [
  row("mail:1", "waiting", "purdue", "Marcus Bell", { detail: "Sponsor deck for the spring LAN", when: "6 days", at: 1, acts: [{ label: "Nudge", run: noop }, { label: "Dismiss", run: noop }] }),
  row("mail:2", "waiting", "hypixel", "Priya Nair and 2 more", { detail: "Render queue access", when: "3 days", at: 2, acts: [{ label: "Nudge", run: noop }, { label: "Dismiss", run: noop }] }),
];

// A workspace is named as the rail names it, so a row that names its own job (Messages, Owed) reads as the rest.
const JOB_NAMES: Record<string, string> = { cosmic: "CosmicGames", hypixel: "Hypixel", purdue: "Purdue Esports", ref: "Refereeing", unify: "UnifyPlatforms", life: "Life" };
const job = (environmentId: string, sector: TodayWorkspace["sector"], open = true): TodayWorkspace => ({ environmentId, workspaceId: `${environmentId}-${sector}`, sector, name: JOB_NAMES[sector] ?? sector, path: `/w/${sector}`, open });
const JOBS = (["cosmic", "hypixel", "purdue", "ref", "unify", "life"] as const).map((sector) => job("box", sector));
const fed = (section: TodaySection, answer: TodayAnswer): Fed => ({ source: { id: section.id, section }, answer });

type State = "day" | "unfolded" | "bones" | "empty" | "hosts" | "lost-elsewhere" | "waits-elsewhere" | "refused" | "lifeos-down" | "unanswered" | "unanswered-long" | "sign-in-refused" | "signed-out" | "withheld" | "pairing" | "connecting" | "clear" | "evening" | "pillars" | "long-job" | "no-jobs" | "sheet" | "sheet-next";

/** A job by its workspace's name, as the rail says it. */

const FULL = [fed(HELD, { rows: HELD_ROWS }), fed(MEETINGS, { rows: MEETING_ROWS }), fed(DUE, { rows: DUE_ROWS }), fed(WAITING, { rows: WAITING_ROWS })];
const ALL_FOLDS: Folds = { more: new Set(["due"]), earlier: new Set(["meetings"]) };

function modelOf(state: State) {
  const opts = (lifeos: LifeosReach = "ok", jobs = JOBS, folds?: Folds) => ({ jobs, lifeos, ...(folds ? { folds } : {}) });
  switch (state) {
    case "day":
      return page(FULL, opts());
    case "unfolded":
      return page(FULL, opts("ok", JOBS, ALL_FOLDS));
    case "bones":
      return page([fed(HELD, { loading: true }), fed(MEETINGS, { loading: true }), fed(DUE, { loading: true }), fed(WAITING, { loading: true })], opts("waiting"));
    case "empty":
      return page([fed(HELD, {}), fed(MEETINGS, { rows: MEETING_ROWS.slice(0, 2), note: "Tomorrow starts at 9:00 AM with Staff sync" }), fed(DUE, {}), fed(WAITING, { rows: WAITING_ROWS })], opts());
    case "hosts":
      return page(
        [fed(HELD, { rows: HELD_ROWS.slice(0, 1), failed: [{ environmentId: "box", error: TIMED_OUT, retry: noop }] }), fed(MEETINGS, { rows: MEETING_ROWS.slice(2) }), fed(DUE, { rows: DUE_ROWS.slice(0, 3) }), fed(WAITING, {})],
        opts("ok", [...JOBS, job("mac", "purdue", false)]),
      );
    case "lost-elsewhere": {
      // The jobs on the Mac are read through its own sessions: one silent, one kept from this computer. Each is one line
      // for the page, naming what every section left out (council round 8).
      // The Mac's jobs' rows are what was left out, so none of them is drawn; Waiting on others lost all it had, and is
      // left out whole (council round 9).
      const lost = (sector: "ref" | "unify", what: string, down: "unreachable" | "withheld") => ({ environmentId: "mac", error: "x", down, sector, said: `${JOB_NAMES[sector]!}'s ${what} left out`, left: { job: JOB_NAMES[sector]!, what }, ...(down === "unreachable" ? { retry: noop } : {}) });
      const onBox = (r: TodayRow): boolean => r.sector !== "ref" && r.sector !== "unify";
      return page(
        [
          fed(HELD, { rows: HELD_ROWS.filter(onBox).slice(0, 1) }),
          fed(MEETINGS, { rows: MEETING_ROWS.slice(2).filter(onBox), failed: [lost("ref", "meetings", "unreachable")] }),
          fed(DUE, { rows: DUE_ROWS.filter(onBox).slice(0, 3), failed: [lost("ref", "tasks", "unreachable"), lost("unify", "tasks", "withheld")] }),
          fed(WAITING, { rows: [], failed: [lost("ref", "mail", "unreachable")] }),
        ],
        opts("ok", [...JOBS.filter((j) => j.sector !== "ref" && j.sector !== "unify"), job("mac", "ref"), job("mac", "unify")]),
      );
    }
    case "waits-elsewhere": {
      // Council round 12: the Mac's jobs are read through its own session, and the Mac says its LifeOS is connecting.
      // One named wait for the page, by host, with what every section left out and no press.
      const waits = (what: string) => ({ environmentId: "mac", error: "", waits: true as const, sector: "ref" as const, said: `${JOB_NAMES.ref!}'s ${what} left out`, left: { job: JOB_NAMES.ref!, what } });
      const onBox = (r: TodayRow): boolean => r.sector !== "ref";
      return page(
        [
          fed(HELD, { rows: HELD_ROWS.filter(onBox).slice(0, 1) }),
          fed(MEETINGS, { rows: MEETING_ROWS.slice(2).filter(onBox), failed: [waits("meetings")] }),
          fed(DUE, { rows: DUE_ROWS.filter(onBox).slice(0, 3), failed: [waits("tasks")] }),
          fed(WAITING, { rows: [], failed: [waits("mail")] }),
        ],
        opts("ok", [...JOBS.filter((j) => j.sector !== "ref"), job("mac", "ref")]),
      );
    }
    case "refused":
      return page(
        [fed(HELD, { rows: HELD_ROWS.slice(0, 1) }), fed(MEETINGS, { rows: MEETING_ROWS.slice(2) }), fed(DUE, { rows: [], failed: [{ environmentId: "box", error: "Uncaught Error", said: "LifeOS could not read tasks", retry: noop }] }), fed(WAITING, { rows: WAITING_ROWS })],
        opts(),
      );
    case "lifeos-down":
      return page(FULL, opts("unreachable"));
    // The box said its LifeOS is connecting: one named wait where the sections that read it stood, no press.
    case "connecting":
      return page(FULL, opts("connecting"));
    case "unanswered":
    case "unanswered-long":
      return page(FULL, opts("unanswered"));
    case "sign-in-refused":
      return page(FULL, opts("refused"));
    case "signed-out":
      return page(FULL, opts("signed-out"));
    case "withheld":
      return page(FULL, opts("withheld"));
    case "pairing":
      return page(FULL, opts("pairing"));
    case "clear":
      return page([fed(HELD, {}), fed(MEETINGS, {}), fed(DUE, {}), fed(WAITING, {})], opts());
    case "evening":
      return page([fed(HELD, {}), fed(MEETINGS, { rows: MEETING_ROWS.slice(0, 2), note: "Tomorrow starts at 9:00 AM with Staff sync" }), fed(DUE, {}), fed(WAITING, {})], opts());
    case "pillars":
      return page(PILLARS, opts());
    case "long-job":
      // A workspace named at length: the job column cuts it, and the row's tip says it whole.
      return page([fed(HELD, { rows: HELD_ROWS.map((r, i) => (i === 0 ? { ...r, job: "UnifyPlatforms client services and events" } : r)) }), ...FULL.slice(1)], opts());
    case "no-jobs":
      return page(FULL, opts("ok", []));
    case "sheet":
    case "sheet-next":
      return page(FULL, opts());
  }
}

// What the other pillars add (docs/agents/work-today.md "Adding to Today"), each through its own row maker with made-up
// values: clashes mark two meetings, Messages, Scheduling and Money bring a section each, the review a row under Also.
const NOON = new Date(2026, 10, 23, 9, 30).getTime();
const PILLARS = [
  fed(HELD, { rows: HELD_ROWS.slice(0, 1) }),
  fed(MEETINGS, { rows: MEETING_ROWS.slice(2).map((r) => ({ ...r, detail: r.key === "event:2" ? "Studio B, with Priya Nair" : r.detail, detailLate: undefined, detailAfter: undefined, whenLine: undefined, acts: [{ label: "Prepare", run: noop }] })) }),
  {
    source: { id: "clashes" },
    answer: {
      marks: [
        { key: "event:1", note: "Overlaps Thumbnail review", late: true, tone: "warning", act: { label: "Resolve", run: noop } },
        { key: "event:2", note: "Overlaps Staff sync", late: true, tone: "warning", act: { label: "Resolve", run: noop } },
        { key: "event:3", whenLine: "Leave 5:10 PM" },
      ],
    },
  },
  fed(DUE, { rows: DUE_ROWS.slice(0, 2) }),
  fed(WAITING, { rows: WAITING_ROWS.slice(0, 1) }),
  fed(messages.section!, {
    rows: chatRows(
      [
        {
          workspace: job("box", "purdue"),
          value: {
            rows: [
              { chatId: "c1", chat: "#esports-staff", who: "Dana Reyes", text: "Can you confirm the ballroom by noon?", at: NOON - 40 * 60_000, source: "teams" },
              { chatId: "c2", chat: "Marcus Bell", who: "Marcus Bell", text: "Sent the sponsor deck, thoughts?", at: NOON - 3 * 3_600_000, source: "slack" },
            ],
          },
        },
      ],
      NOON,
      noop,
    ),
  }),
  fed(meet.section!, {
    rows: attentionRows(
      [
        { key: "booking.asked:b1", kind: "booking.asked", sector: "purdue", title: "Intro call, Tue, Nov 24, 2:00 PM", at: NOON - 3_600_000, by: new Date(2026, 10, 24, 14).getTime(), ref: { table: "meetBookings", id: "b1" } },
        // Two requests for one page on one far date: the column says the date alone; beside the verbs, each its clock.
        { key: "booking.asked:b2", kind: "booking.asked", sector: "purdue", title: "Intro call, Tue, Dec 8, 10:00 AM", at: NOON - 3_600_000, by: new Date(2026, 11, 8, 10).getTime(), ref: { table: "meetBookings", id: "b2" } },
        { key: "booking.asked:b3", kind: "booking.asked", sector: "purdue", title: "Intro call, Tue, Dec 8, 3:30 PM", at: NOON - 3_600_000, by: new Date(2026, 11, 8, 15, 30).getTime(), ref: { table: "meetBookings", id: "b3" } },
        { key: "poll.complete:p1", kind: "poll.complete", sector: "purdue", title: "Captains check-in", at: NOON - 2 * 3_600_000, ref: { table: "meetPolls", id: "p1" } },
      ],
      { workspaceOf: (sector) => job("box", sector), open: noop, decide: async () => {}, retry: async () => {} },
      NOON,
    ),
  }),
  fed(money.section!, {
    rows: owedRows(
      [
        { workspace: job("box", "unify"), value: { rows: [{ workspaceId: "box-unify", sector: "unify", row: 4, who: "Northfield Parks", what: "November hosting", amount: 42_000, since: "2026-11-02", way: "toHim", reimburse: false }], toConfirm: 0 } },
        { workspace: job("box", "ref"), value: { rows: [{ workspaceId: "box-ref", sector: "ref", row: 9, who: "Shell", what: "Fuel to Harrison", amount: 3_812, since: "2026-11-19", way: "toHim", reimburse: true }], toConfirm: 0 } },
      ],
      "2026-11-23",
    ),
  }),
  { source: { id: "review" }, answer: { rows: [readyRow({ from: new Date(2026, 10, 16).getTime(), madeAt: new Date(2026, 10, 20, 16).getTime() }, NOON, "America/Indiana/Indianapolis")] } },
] satisfies Fed[];

const HOSTS: Record<string, string> = { box: "The box", mac: "Mac" };

// ── the held sheet's body, as the Outbox's own detail draws it ─────────────

const HELD_MAIL: OutboxItem = {
  ref: { at: "lifeos", table: "outbox", id: "ob_1" },
  kind: "mail.send",
  workspaceId: "ws",
  sessionId: null,
  sector: "purdue",
  summary: "Reply to Dana Reyes: Spring budget, second draft",
  verb: "Send",
  account: null,
  state: "held",
  payload: {
    id: "ob_1",
    status: "draft",
    message: {
      kind: "mail",
      accountId: "acct",
      to: [{ name: "Dana Reyes", address: "dana.reyes@example.edu" }],
      cc: [],
      bcc: [],
      subject: "Re: Spring budget, second draft",
      html: "",
      text: "Hi Dana,\n\nThe second draft holds the ballroom at 2,600 and moves prizes to 1,100. Food stays at 480. The request form is attached.\n\nLandon",
      from: { address: "landon@example.edu" },
    },
  },
  createdAt: new Date(2026, 10, 23, 7, 42).getTime(),
  decidedBy: null,
  decidedAt: null,
  n: 12,
  why: "lifeos",
  grantId: null,
  error: null,
  result: null,
  routineRunId: null,
  updatedAt: new Date(2026, 10, 23, 7, 42).getTime(),
};
const link = {
  environmentId: "box",
  profile: "local",
  connected: true,
  onOpen: () => () => {},
  onClose: () => () => {},
  onPush: () => () => {},
  request: <T,>(method: string): Promise<T> => (method === "work.outbox.get" ? Promise.resolve(HELD_MAIL as T) : Promise.reject(new Error(`no ${method}`))),
} as unknown as Link;

export function TodayPreview({ state = "day" }: { state?: State }) {
  if (state === "sheet" || state === "sheet-next") {
    Object.assign(registry, { primary: () => link, linkOf: () => link });
    return (
      // The sheet's own box: 520px, the popover's fill and corners (components/ui/sheet.tsx).
      <div data-slot="sheet-content" className="flex h-[560px] w-[520px] max-w-full flex-col overflow-hidden rounded-2xl bg-popover text-sm text-popover-foreground shadow-overlay ring-1 ring-border">
        <HeldSheetBody
          item={{ ...HELD_MAIL, environmentId: "box" } as HostItem}
          left={state === "sheet" ? 3 : 2}
          done={state === "sheet" ? 0 : 1}
          workspace="Purdue Esports"
          host="The box"
          close={
            <Button variant="ghost" size="icon-sm" aria-label="Close" className="text-muted-foreground">
              <X />
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div className={`flex w-full flex-col overflow-hidden rounded-lg border border-border bg-background ${state === "clear" || state === "evening" || state === "no-jobs" ? "h-[360px]" : ""}`}>
      <PlaceFrame place="today" label="Today" icon={workPlaceRow("today")?.icon} head={<time className="text-xs tabular-nums text-muted-foreground">Mon, Nov 23</time>} besideRail onClose={noop}>
        <div className="flex min-h-0 flex-1 flex-col">
          <TodayPageView model={modelOf(state)} hostName={(id) => HOSTS[id] ?? "A host"} jobName={(sector) => JOB_NAMES[sector] ?? sector} lifeosHost={state === "unanswered-long" ? "Purdue Esports Office MacBook Pro" : HOSTS.box} onRetryLifeos={noop} />
        </div>
      </PlaceFrame>
    </div>
  );
}
