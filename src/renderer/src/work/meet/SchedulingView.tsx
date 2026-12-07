import { memo, useEffect, useState, type KeyboardEvent } from "react";
import { formatStamp } from "work-kit/views/lib/format";
import { pageLine, pageMark, pollLine, pollMark, type MeetList, type PageRow, type PollRow } from "@shared/work/meet";
import { ChevronDown, Plus, Users } from "../../chrome/icons";
import { Link } from "../icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Region } from "../../components/bones";
import { Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { ROW_PRESS } from "../../components/ui/press";
import { StatusMark } from "../../components/ui/status";
import { cn } from "../../lib/cn";
import { openWorkView, useWorkView } from "../../lib/workSwitch";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { moveBetweenRows } from "../rowKeys";
import { BackTitle } from "../shell/BackTitle";
import { refreshLifeos, sessionWaits } from "../shell/lifeos";
import { downOf } from "../shell/lifeosDown";
import { useMinute } from "../tasks/minute";
import type { WorkViewProps } from "../views/registry";
import { LIST_COLUMN, ROW_BOX, RowWords, SchedulingDrawing, SECTION_HEADING } from "./bones";
import { meetErrorWords, useBooking, useMeetList, usePage, usePoll } from "./data";
import { PageHead, PageScreen } from "./PageScreen";
import { MeetLayers, layersChunk, openMaker, openPageMaker, placeFor, setPlace, targetOf, useMeetPlace } from "./place";
import { PollReport, ReportHead } from "./PollReport";

/**
 * Scheduling (docs/agents/work-meet.md "Scheduling"; prototype maker.html, "List"): a job's polls, then its booking
 * pages, one row each: the state's mark, the title, one line of state, the time last. ↑ ↓ move between rows. A
 * draft opens the maker; any other poll opens its report in this same view, whose header then walks back here.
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
        <ListRows workspaceId={workspace.id} list={ready} />
      ) : null}
    </Region>
  );
}

/** ↑ and ↓ from row to row across both sections, as every Work list moves. */
const rowKeys = (e: KeyboardEvent<HTMLElement>): void => void moveBetweenRows(e, "[data-meet-row]");

export function ListRows({ workspaceId, list, now }: { workspaceId: string; list: MeetList; now?: number }) {
  const minute = useMinute();
  const at = now ?? minute;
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
  return (
    <div data-scheduling={workspaceId} onKeyDown={rowKeys} className={LIST_COLUMN}>
      {list.polls.length ? (
        <section aria-labelledby={`polls-${workspaceId}`}>
          <h2 id={`polls-${workspaceId}`} className={SECTION_HEADING}>
            Polls
          </h2>
          <div role="list">
            {list.polls.map((row) => (
              <PollRowView key={row._id} workspaceId={workspaceId} row={row} now={at} />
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
              <PageRowView key={row._id} workspaceId={workspaceId} row={row} now={at} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

const PollRowView = memo(function PollRowView({ workspaceId, row, now }: { workspaceId: string; row: PollRow; now: number }) {
  const mark = pollMark(row);
  const title = row.title.trim();
  return (
    <div role="listitem">
      <ItemButton
        data-meet-row={row._id}
        size="xs"
        aria-label={`${title || "Untitled poll"}, ${mark.word}`}
        onClick={() => (row.state === "draft" ? openMaker(workspaceId, row._id) : setPlace(workspaceId, { poll: row._id, page: null, booking: null }))}
        className={cn(ROW_BOX, "h-auto flex-nowrap", ROW_PRESS)}
      >
        <RowWords
          mark={<StatusMark state={mark.state} word={false} aria-hidden />}
          title={title || <span className="text-muted-foreground">Untitled poll</span>}
          line={pollLine(row, now, ZONE)}
          when={formatStamp(row.updatedAt, now)}
          tone={row.needsHim ? "warning" : undefined}
        />
      </ItemButton>
    </div>
  );
});

/** A booking page's row: a draft opens its maker, any other its own screen. */
const PageRowView = memo(function PageRowView({ workspaceId, row, now }: { workspaceId: string; row: PageRow; now: number }) {
  const mark = pageMark(row);
  return (
    <div role="listitem">
      <ItemButton
        data-meet-row={row._id}
        size="xs"
        aria-label={`${row.title}, ${mark.word}`}
        onClick={() => (row.state === "draft" ? openPageMaker(workspaceId, row._id) : setPlace(workspaceId, { page: row._id, poll: null, booking: null }))}
        className={cn(ROW_BOX, "h-auto flex-nowrap", ROW_PRESS)}
      >
        <RowWords mark={<StatusMark state={mark.state} word={false} aria-hidden />} title={row.title} line={pageLine(row)} when={formatStamp(row.updatedAt, now)} tone={row.needsHim ? "warning" : undefined} />
      </ItemButton>
    </div>
  );
});
