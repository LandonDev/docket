// bun run ui:preview src/renderer/src/surfaces/threads/master/pastTimes.preview.tsx#LandedTimes --shot --fresh
// How a finished thread's expected times went (docs/agents/etas.md "The history of a thread's times"): a Landed
// row on the master board, the "Expected times" submenu of its menu (drawn in the open beside it, since a static
// page has no hover), and the line in the thread's own strip with what its press opens.
import type { EtaPast } from "@server/shared/contract-eta";
import { ChevronRight } from "../../../chrome/icons";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { MasterRowView } from "./MasterRow";
import { landedWhen } from "./boardModel";
import { ThreadPast } from "../ThreadFinish";
import { PastList } from "./pastTimes";

const MIN = 60_000;
/** Monday 2026-12-07, 9:00 AM where the page is drawn. */
const NOW = new Date(2026, 11, 7, 9, 0).getTime();
export const previewClock = NOW;
const at = (h: number, m: number): number => new Date(2026, 11, 7, h, m).getTime();
const noop = () => {};

type Case = { id: string; title: string; finish: number; past: EtaPast | undefined };

const CASES: Case[] = [
  {
    // Its time moved three times, each for a cause the host could name, and it ended well after the first time said.
    id: "moved",
    title: "Sync engine",
    finish: at(3, 34),
    past: {
      kept: true,
      first: { at: at(1, 10), eta: at(2, 10) },
      moves: [
        { at: at(1, 40), was: at(2, 10), eta: at(2, 40), why: "more-work", cause: { kind: "threads-added", count: 3 } },
        { at: at(2, 5), was: at(2, 40), eta: at(3, 0), why: "gate-failed" },
        { at: at(2, 50), was: at(3, 0), eta: at(3, 30), why: "step-late", step: "Large files" },
        { at: at(3, 20), was: at(3, 30), eta: at(3, 40), why: "review-round" },
      ],
      finish: at(3, 34),
    },
  },
  {
    // It finished sooner than first said, with no move told.
    id: "early",
    title: "Offline banner",
    finish: at(4, 48),
    past: { kept: true, first: { at: at(4, 5), eta: at(5, 0) }, moves: [], finish: at(4, 48) },
  },
  {
    // It ended before its host kept any times: what is true is said, and nothing guessed.
    id: "old",
    title: "Icon sweep",
    finish: at(0, 12) - 2 * 24 * 60 * MIN,
    past: undefined,
  },
];

const meta = (c: Case): SessionMeta =>
  ({
    id: c.id,
    environmentId: "local",
    parentId: null,
    projectId: "p",
    workspaceId: null,
    threadType: "implementation",
    provider: "claude",
    model: "claude-opus-5-5",
    reasoning: "high",
    title: c.title,
    cwd: "/wt/p",
    status: "idle",
    archived: false,
    pinned: false,
    busySince: null,
    createdAt: c.finish - 90 * MIN,
    updatedAt: c.finish,
  }) as SessionMeta;

/** The row as the board draws it: one line, its clock when it landed, nothing new at rest. */
function Row({ c }: { c: Case }) {
  return (
    <MasterRowView
      meta={meta(c)}
      digest={{ since: c.finish, ...(c.past ? { past: c.past } : {}) }}
      agents={null}
      landed
      host={null}
      hostGlyph={() => null}
      onOpen={noop}
      menu={{ rowsFor: () => [], onPick: noop, onOpenChange: noop }}
      group="landed"
      dense
      clock={landedWhen(c.finish, NOW)}
      now={NOW}
    />
  );
}

/** The row's menu with its last row open: the menu's own surface and row, by hand (a static page opens no submenu). */
function Menu({ c }: { c: Case }) {
  return (
    <div className="flex flex-wrap items-start gap-1" data-preview-menu>
      <div className="w-44 shrink-0 rounded-lg bg-popover py-1 text-[13px] text-popover-foreground shadow-overlay ring-1 ring-border">
        <div className="px-3 py-1 text-muted-foreground">Open</div>
        <div className="px-3 py-1 text-muted-foreground">Archive</div>
        <div className="my-1 h-px bg-border" />
        <div className="mx-1 flex items-center rounded-md bg-muted px-2 py-1">
          Expected times
          <ChevronRight className="ms-auto size-3.5 text-muted-foreground" />
        </div>
      </div>
      <div className="min-w-40 rounded-lg bg-popover py-1 text-popover-foreground shadow-overlay ring-1 ring-border">
        <div className="flex items-center gap-2 px-3 py-1 text-xs text-muted-foreground">
          <span className={c.past ? "flex w-72 max-w-full" : "flex max-w-full"}>
            <PastList past={c.past} now={NOW} />
          </span>
        </div>
      </div>
    </div>
  );
}

/** The thread's own strip at rest, where its finish stood, its press held open (the popover is drawn under the page's fixture). */
function Strip({ c }: { c: Case }) {
  return (
    <div className="relative flex h-7 items-center border-x border-transparent px-1.5 text-xs" data-preview-strip>
      <ThreadPast past={c.past ?? { kept: false, moves: [], finish: c.finish }} now={NOW} defaultOpen />
    </div>
  );
}

export function LandedTimes() {
  return (
    <div className="flex w-full flex-col gap-6 bg-background p-4">
      <div data-board-pane className="@container flex flex-col">
        {CASES.map((c) => (
          <Row key={c.id} c={c} />
        ))}
      </div>
      {CASES.map((c) => (
        <div key={c.id} className="flex flex-col gap-3">
          <Menu c={c} />
          <Strip c={c} />
        </div>
      ))}
    </div>
  );
}
