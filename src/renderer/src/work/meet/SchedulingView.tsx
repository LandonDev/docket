import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { formatStamp } from "work-kit/views/lib/format";
import { pageLine, pageMark, pollLine, pollMark, type MeetList, type PageRow, type PollRow } from "@shared/work/meet";
import { ChevronDown, MoreHorizontal, Plus, Users } from "../../chrome/icons";
import { Link } from "../icons";
import { RowsContextMenu, RowsMenu, type MenuOpen, type MenuRow } from "../../chrome/menuRows";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Region } from "../../components/bones";
import { Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../components/ui/press";
import { reveal, yields } from "../../components/ui/reveal";
import { Tip } from "../../components/tip";
import { StatusMark } from "../../components/ui/status";
import { cn } from "../../lib/cn";
import { openWorkView, useWorkView } from "../../lib/workSwitch";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { menuKey, moveBetweenRows } from "../rowKeys";
import { BackTitle } from "../shell/BackTitle";
import { refreshLifeos, sessionWaits, type LifeosSession } from "../shell/lifeos";
import { downOf } from "../shell/lifeosDown";
import { useMinute } from "../tasks/minute";
import type { WorkViewProps } from "../views/registry";
import { LIST_COLUMN, ROW_BOX, RowWords, SchedulingDrawing, SECTION_HEADING } from "./bones";
import { meetErrorWords, useBooking, useMeetList, usePage, usePoll } from "./data";
import { PageHead, PageScreen } from "./PageScreen";
import { MeetLayers, layersChunk, openMaker, openPageMaker, placeFor, setPlace, targetOf, useMeetPlace } from "./place";
import { PollReport, ReportHead } from "./PollReport";
import { pageRows, pickPage, pickPoll, pollRows } from "./verbs";

/**
 * Scheduling (docs/agents/work-meet.md "Scheduling"; prototype maker.html, "List"): a job's polls, then its booking
 * pages, one row each: the state's mark, the title, one line of state, the time last. ↑ ↓ move between rows. A
 * draft opens the maker; any other poll opens its report in this same view, whose header then walks back here. A row's
 * menu (a right-press, its ⋯, the menu key) holds a draft's Edit…, Duplicate, Delete… and any other's Open, Share…,
 * Duplicate, Delete… (verbs.ts).
 */

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// No screen of Scheduling has a title below its header: each keeps its name there at every width (`keepName`).
export function Title(props: WorkViewProps) {
  const { poll, page } = useMeetPlace(props.workspace.id);
  if (!poll && !page) return <BackTitle keepName back="Agenda" name="Scheduling" onBack={() => openWorkView({ workspaceId: props.workspace.id, view: "agenda" })} />;
  return poll ? <PollTitle {...props} id={poll} /> : <PageTitle {...props} id={page!} />;
}

const back = (workspaceId: string) => () => setPlace(workspaceId, { poll: null, page: null, booking: null });

/** A poll's name, from the poll itself: one the list does not hold yet is still named. */
function PollTitle(props: WorkViewProps & { id: string }) {
  const read = usePoll(props.lifeos, props.id);
  const title = read.status === "ready" ? read.value?.title || "Untitled poll" : undefined;
  return <BackTitle keepName back="Scheduling" name={title} onBack={back(props.workspace.id)} />;
}

function PageTitle(props: WorkViewProps & { id: string }) {
  const read = usePage(props.lifeos, props.id);
  const title = read.status === "ready" ? read.value?.title || "Untitled page" : undefined;
  return <BackTitle keepName back="Scheduling" name={title} onBack={back(props.workspace.id)} />;
}

/** New's rows here and in Agenda's header: a poll, or a booking page. */
export const NEW_ROWS: MenuRow[] = [
  { kind: "item", id: "poll", label: "Poll for a time…", icon: Users },
  { kind: "item", id: "page", label: "Booking page…", icon: Link },
];

export function Head(props: WorkViewProps) {
  const { poll, page } = useMeetPlace(props.workspace.id);
  const list = useMeetList(props.lifeos, props.sector);
  // What the header's verbs act on is LifeOS's: a session that is down has nothing under them.
  if (downOf(props.lifeos)) return null;
  if (poll) return <ReportHead {...props} id={poll} />;
  if (page) return <PageHead {...props} id={page} />;
  // An empty list's own Empty holds the verbs: they are not said twice. Until the list answers, New waits too, so the
  // header does not draw a press an empty list then takes away.
  if (list.status !== "ready" || (!list.value.polls.length && !list.value.pages.length)) return null;
  return (
    <RowsMenu
      label="New"
      align="end"
      rows={NEW_ROWS}
      onPick={(id) => (id === "page" ? openPageMaker(props.workspace.id) : openMaker(props.workspace.id))}
      onOpenChange={(open) => open && layersChunk.preload()}
      trigger={
        <Button variant="ghost" size="sm">
          <Plus />
          New
          <ChevronDown className="-ms-0.5 text-muted-foreground" />
        </Button>
      }
    />
  );
}

/** The maker and the share dialog, drawn by the frame beside the body. */
export function Kept(props: WorkViewProps) {
  return <MeetLayers {...props} />;
}

export function View(props: WorkViewProps) {
  const workspaceId = props.workspace.id;
  const { poll, page, booking } = useMeetPlace(workspaceId);
  // A row asked for from elsewhere (a search hit's `at`: "poll:", "page:" or "booking:"): taken once, then cleared.
  const wanted = useWorkView();
  const ask = wanted?.workspaceId === workspaceId && wanted.view === "scheduling" ? wanted.at : undefined;
  useEffect(() => {
    if (!ask) return;
    setPlace(workspaceId, placeFor(targetOf(ask)));
    openWorkView({ workspaceId, view: "scheduling" });
  }, [ask, workspaceId]);
  // A session that cannot read is the frame's to say, with its own press; nothing pulses under it.
  if (!props.lifeos.client && !sessionWaits(props.lifeos)) return null;
  if (poll) return <PollReport {...props} id={poll} />;
  if (page) return <PageScreen {...props} id={page} />;
  if (booking) return <BookingsPage {...props} id={booking} />;
  return <SchedulingList {...props} />;
}

/** A booking named alone (a tell's): its page is read from it, then its screen stands with the booking open. */
function BookingsPage(props: WorkViewProps & { id: string }) {
  const read = useBooking(props.lifeos, props.id);
  const pageId = read.status === "ready" ? read.value?.pageId : undefined;
  useEffect(() => {
    if (pageId) setPlace(props.workspace.id, { page: pageId });
    else if (read.status === "ready") setPlace(props.workspace.id, { booking: null });
  }, [pageId, read.status, props.workspace.id]);
  return <SchedulingDrawing />;
}

function SchedulingList(props: WorkViewProps) {
  const [round, setRound] = useState(0);
  return <ListBody key={round} {...props} again={() => setRound((n) => n + 1)} />;
}

function ListBody({ env, workspace, sector, lifeos, again }: WorkViewProps & { again: () => void }) {
  const list = useMeetList(lifeos, sector);
  const [retrying, setRetrying] = useState(false);
  const failed = lifeos.client && list.status === "failed" ? list.error : null;
  const ready = lifeos.client && list.status === "ready" ? list.value : null;
  return (
    <Region loading={failed === null && !ready} label="Loading Scheduling" bones={() => <SchedulingDrawing />}>
      {failed !== null ? (
        <EmptyState
          title="Scheduling did not load"
          line={meetErrorWords(failed, "LifeOS did not answer")}
          action={{
            label: "Retry",
            busy: retrying,
            onClick: () => {
              setRetrying(true);
              void refreshLifeos(env)
                .catch(() => undefined)
                .finally(() => {
                  setRetrying(false);
                  again();
                });
            },
          }}
        />
      ) : ready ? (
        <ListRows env={env} workspaceId={workspace.id} lifeos={lifeos} list={ready} />
      ) : null}
    </Region>
  );
}

/** A row's menu id: its kind and LifeOS's id, as a search hit names it (`targetOf`). */
const menuId = (kind: "poll" | "page", id: string): string => `${kind}:${id}`;

type ListProps = { env: string; workspaceId: string; lifeos: LifeosSession; list: MeetList; now?: number };

export function ListRows({ env, workspaceId, lifeos, list, now }: ListProps) {
  const minute = useMinute();
  const at = now ?? minute;
  // The row whose menu is open keeps its wash and its ⋯, so the menu stays tied to it.
  const [held, setHeld] = useState<string | null>(null);
  const menuAt = useRef<((at: MenuOpen) => void) | null>(null);
  // Under the ⋯, which takes the focus back when the menu closes.
  const more = useCallback((id: string, button: HTMLElement) => {
    const box = button.getBoundingClientRect();
    menuAt.current?.({ x: box.left, y: box.bottom + 4, id, opener: button });
  }, []);
  if (!list.polls.length && !list.pages.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No polls or booking pages</EmptyTitle>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => openMaker(workspaceId)}>
            Poll for a time…
          </Button>
          <Button size="sm" variant="secondary" onClick={() => openPageMaker(workspaceId)}>
            Booking page…
          </Button>
        </EmptyContent>
      </Empty>
    );
  const find = (id: string | null) => ({
    poll: list.polls.find((p) => id === menuId("poll", p._id)),
    page: list.pages.find((p) => id === menuId("page", p._id)),
  });
  const there = { env, workspaceId, lifeos };
  // ↑ and ↓ from row to row across both sections, as every Work list moves; the menu key or Shift+F10 opens the row's menu under it.
  const keys = (e: KeyboardEvent<HTMLElement>): void => {
    if (menuKey(e)) {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-menu-id]")?.dataset.menuId;
      if (!id) return;
      e.preventDefault();
      menuAt.current?.({ x: 0, y: 0, id });
      return;
    }
    void moveBetweenRows(e, "[data-meet-row]", "[data-row-open]");
  };
  return (
    <RowsContextMenu
      label="Scheduling actions"
      lazyMount
      openRef={menuAt}
      onOpenChange={(open, id) => setHeld(open ? id : null)}
      rowsFor={(id) => {
        const { poll, page } = find(id);
        return poll ? pollRows(poll) : page ? pageRows(page) : null;
      }}
      onPick={(pick, id) => {
        const { poll, page } = find(id);
        if (poll) pickPoll(pick, there, poll);
        else if (page) pickPage(pick, there, page);
      }}
    >
      <div data-scheduling={workspaceId} onKeyDown={keys} className={LIST_COLUMN}>
        {list.polls.length ? (
          <section aria-labelledby={`polls-${workspaceId}`}>
            <h2 id={`polls-${workspaceId}`} className={SECTION_HEADING}>
              Polls
            </h2>
            <div role="list">
              {list.polls.map((row) => (
                <PollRowView key={row._id} workspaceId={workspaceId} row={row} now={at} held={held === menuId("poll", row._id)} onMore={more} />
              ))}
            </div>
          </section>
        ) : null}
        {list.pages.length ? (
          <section aria-labelledby={`pages-${workspaceId}`}>
            <h2 id={`pages-${workspaceId}`} className={SECTION_HEADING}>
              Booking pages
            </h2>
            <div role="list">
              {list.pages.map((row) => (
                <PageRowView key={row._id} workspaceId={workspaceId} row={row} now={at} held={held === menuId("page", row._id)} onMore={more} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </RowsContextMenu>
  );
}

/**
 * A row (README `ItemButton`, `ROW_HOLDS`): its open control laid over it, its words above that, and at its end a ⋯
 * that shows on hover or keyboard focus, the time giving way under it, and stays while its menu is open.
 */
function MeetRow({ id, name, word, held, onOpen, onMore, children }: { id: string; name: string; word: string; held: boolean; onOpen: () => void; onMore: More; children: ReactNode }) {
  return (
    <div role="listitem" data-menu-id={id} className={cn("group/row", ROW_BOX, ROW_HOLDS, held && "bg-foreground/5")}>
      <ItemButton data-meet-row={id} data-row-open aria-label={`${name}, ${word}`} onClick={onOpen} className={ROW_OPEN} />
      <span className={cn("flex min-w-0 flex-1 items-start gap-3", ROW_SHOWS)}>{children}</span>
      {/* The 24px press centred on the title's 20px line. */}
      <span className={cn("absolute end-2 top-1", held ? "opacity-100" : reveal("row", { row: true, overlay: true }))}>
        <Tip label="More">
          <Button variant="ghost" size="icon-xs" aria-label={`More for ${name}`} onClick={(e) => onMore(id, e.currentTarget)}>
            <MoreHorizontal />
          </Button>
        </Tip>
      </span>
    </div>
  );
}

type More = (id: string, button: HTMLElement) => void;
/** The time gives way to the ⋯ on hover and keyboard focus, and while the row's menu is open. */
const WHEN = yields("row");

const PollRowView = memo(function PollRowView({ workspaceId, row, now, held, onMore }: { workspaceId: string; row: PollRow; now: number; held: boolean; onMore: More }) {
  const mark = pollMark(row);
  const title = row.title.trim();
  return (
    <MeetRow
      id={menuId("poll", row._id)}
      name={title || "Untitled poll"}
      word={mark.word}
      held={held}
      onMore={onMore}
      onOpen={() => (row.state === "draft" ? openMaker(workspaceId, row._id) : setPlace(workspaceId, { poll: row._id, page: null, booking: null }))}
    >
      <RowWords
        mark={<StatusMark state={mark.state} word={false} aria-hidden />}
        title={title || <span className="text-muted-foreground">Untitled poll</span>}
        line={pollLine(row, now, ZONE)}
        when={formatStamp(row.updatedAt, now)}
        whenClass={held ? "opacity-0" : WHEN}
        tone={row.needsHim ? "warning" : undefined}
      />
    </MeetRow>
  );
});

/** A booking page's row: a draft opens its maker, any other its own screen. */
const PageRowView = memo(function PageRowView({ workspaceId, row, now, held, onMore }: { workspaceId: string; row: PageRow; now: number; held: boolean; onMore: More }) {
  const mark = pageMark(row);
  return (
    <MeetRow
      id={menuId("page", row._id)}
      name={row.title}
      word={mark.word}
      held={held}
      onMore={onMore}
      onOpen={() => (row.state === "draft" ? openPageMaker(workspaceId, row._id) : setPlace(workspaceId, { page: row._id, poll: null, booking: null }))}
    >
      <RowWords mark={<StatusMark state={mark.state} word={false} aria-hidden />} title={row.title} line={pageLine(row)} when={formatStamp(row.updatedAt, now)} whenClass={held ? "opacity-0" : WHEN} tone={row.needsHim ? "warning" : undefined} />
    </MeetRow>
  );
});
