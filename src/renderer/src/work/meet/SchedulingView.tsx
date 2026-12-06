import { memo, useState, type KeyboardEvent } from "react";
import { formatStamp } from "work-kit/views/lib/format";
import { pageLine, pageMark, pollLine, pollMark, type MeetList, type PageRow, type PollRow } from "@shared/work/meet";
import { Plus } from "../../chrome/icons";
import { Region } from "../../components/bones";
import { Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { ROW_PRESS } from "../../components/ui/press";
import { StatusMark } from "../../components/ui/status";
import { cn } from "../../lib/cn";
import { openWorkView } from "../../lib/workSwitch";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { moveBetweenRows } from "../rowKeys";
import { BackTitle } from "../shell/BackTitle";
import { refreshLifeos, sessionWaits } from "../shell/lifeos";
import { downOf } from "../shell/lifeosDown";
import { useMinute } from "../tasks/minute";
import type { WorkViewProps } from "../views/registry";
import { LIST_COLUMN, ROW_BOX, RowWords, SchedulingDrawing, SECTION_HEADING } from "./bones";
import { meetErrorWords, useMeetList } from "./data";
import { MeetLayers, layersChunk, openMaker, setPlace, useMeetPlace } from "./place";
import { PollReport, ReportHead } from "./PollReport";

/**
 * Scheduling (docs/agents/work-meet.md "Scheduling"; prototype maker.html, "List"): a job's polls, then its booking
 * pages, one row each: the state's mark, the title, one line of state, the time last. ↑ ↓ move between rows. A
 * draft opens the maker; any other poll opens its report in this same view, whose header then walks back here.
 */

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Title(props: WorkViewProps) {
  const { poll } = useMeetPlace(props.workspace.id);
  const list = useMeetList(props.lifeos, props.sector);
  if (!poll) return <BackTitle back="Agenda" name="Scheduling" onBack={() => openWorkView({ workspaceId: props.workspace.id, view: "agenda" })} />;
  const title = list.status === "ready" ? list.value.polls.find((p) => p._id === poll)?.title : undefined;
  return <BackTitle back="Scheduling" name={title} onBack={() => setPlace(props.workspace.id, { poll: null })} />;
}

export function Head(props: WorkViewProps) {
  const { poll } = useMeetPlace(props.workspace.id);
  const list = useMeetList(props.lifeos, props.sector);
  // What the header's verbs act on is LifeOS's: a session that is down has nothing under them.
  if (downOf(props.lifeos)) return null;
  if (poll) return <ReportHead {...props} id={poll} />;
  // An empty list's own Empty holds the verb: it is not said twice.
  if (list.status === "ready" && !list.value.polls.length && !list.value.pages.length) return null;
  return (
    <Button variant="ghost" size="sm" {...layersChunk.intent} onClick={() => openMaker(props.workspace.id)}>
      <Plus />
      New poll
    </Button>
  );
}

/** The maker and the share dialog, drawn by the frame beside the body. */
export function Kept(props: WorkViewProps) {
  return <MeetLayers {...props} />;
}

export function View(props: WorkViewProps) {
  const { poll } = useMeetPlace(props.workspace.id);
  // A session that cannot read is the frame's to say, with its own press; nothing pulses under it.
  if (!props.lifeos.client && !sessionWaits(props.lifeos)) return null;
  if (poll) return <PollReport {...props} id={poll} />;
  return <SchedulingList {...props} />;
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
  if (!list.polls.length && !list.pages.length) return <EmptyState title="No polls or booking pages" action={{ label: "Poll for a time…", onClick: () => openMaker(workspaceId) }} />;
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
              <PageRowView key={row._id} row={row} now={at} />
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
        onClick={() => (row.state === "draft" ? openMaker(workspaceId, row._id) : setPlace(workspaceId, { poll: row._id }))}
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

/** A booking page's row. Its own screen comes with booking pages; until then the row says where it stands and opens nothing. */
const PageRowView = memo(function PageRowView({ row, now }: { row: PageRow; now: number }) {
  const mark = pageMark(row);
  return (
    <div role="listitem" data-meet-row={row._id} tabIndex={-1} aria-label={`${row.title}, ${mark.word}`} className={cn(ROW_BOX, "border border-transparent")}>
      <RowWords mark={<StatusMark state={mark.state} word={false} aria-hidden />} title={row.title} line={pageLine(row)} when={formatStamp(row.updatedAt, now)} tone={row.needsHim ? "warning" : undefined} />
    </div>
  );
});
