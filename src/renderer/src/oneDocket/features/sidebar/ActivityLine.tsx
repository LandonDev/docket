import { stageWords } from "@shared/etaWords";
import { reviewLine } from "@shared/reviewWords";
import { useLiveReview } from "../../../lib/threads/reviewPort";
import { useMinuteClock } from "../../../lib/turnClock";
import { memo, useState } from "react";
import { InlineRename } from "../../../chrome/WorkspaceSessions";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { Star, ChevronRight } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { cn } from "../../../lib/cn";
import { ItemButton } from "../../../components/ui/item";
import { Tip, TruncateTip } from "../../../components/tip";
import { StatusMark, STATUS_WORD, threadStateOf } from "../../../components/ui/status";
import { ClearNeed } from "../clearNeed";
import { needMark } from "../needMark";
import { dayShort, dayTime } from "../../../lib/duration";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { causeWords } from "../../../surfaces/threads/master/boardModel";
import { tallyRender } from "../../../lib/devRenders";
import { sameData } from "../../../lib/keptValue";
import { clocked, type ActivityHost, type NeedTarget } from "../activity/activity";
import { Elapsed } from "../activity/Elapsed";
import { estimatedPercent, finishOf, FinishWords, passPercent } from "../activity/progress";
import { ProjectMark } from "../layout/ProjectMark";
import type { WorkspaceGroup } from "../../identity";
import { RunningMark } from "../../RunningMark";
import { batchPass, dormant, finished, passCount, type Item } from "./scope";
import { workOf } from "./column";

/** A master's final status stays under its name this long after it rested; an older one is one line. */
const RECENT = 48 * 60 * 60 * 1000;

/**
 * The column draws its own bar, across the line and over its words, where Overview's `EstimatedProgress` draws the
 * words then the bar. Both read the one number.
 * A bar's fill is the percent the card prints (`estimatedPercent`, activity/progress.tsx): the host's estimate of
 * the work behind it, for a master its batch's in the pass now on. It is never the count of threads or tasks
 * done. With no percent there is no bar: an empty track would read as nought.
 */
function Bar({ percent }: { percent: number }) {
  return (
    <span className="local-progress" data-progress={percent} aria-hidden>
      <span style={{ width: percent + "%" }} />
    </span>
  );
}

/** A thread's checklist in words: "7/9 tasks", as a master says "2/4 threads". None once the whole list is done. */
function tasksOf(item: Item): string | null {
  const { total, done } = item.row;
  if (item.row.isMaster || total == null || total <= 0 || done == null || (done === total && finished(item))) return null;
  return done + "/" + total + (total === 1 ? " task" : " tasks");
}

export function isOffline(host?: ActivityHost) {
  return !host || host.state === "offline" || host.state === "stale";
}

export const ActivityLine = memo(function ActivityLine({
  item,
  offline,
  current,
  showHost,
  section,
  needs,
  clear,
  expanded,
  toggle,
  open,
  rename,
  place,
  under,
  lifted,
}: {
  item: Item;
  offline: boolean;
  current: boolean;
  showHost: boolean;
  section: string;
  /** A thread under this row needs him while the row hides it and its heading does not say so. */
  needs?: boolean;
  /** The needs the row's amber mark stands for: Clear is drawn for them, off with its reason where this window may not clear. */
  clear?: readonly NeedTarget[] | null;
  expanded: boolean;
  toggle?: (item: Item) => void;
  open: (item: Item, anchor?: number) => void;
  rename?: (id: string, title: string) => void;
  /** The place the row is of, where no heading says so: the group at the top of a tab. A repo's name with its
   *  mark, or a project's with its home repo's, if it has one. */
  place?: { label: string; mark?: WorkspaceGroup };
  /** Its master's name, on a batch thread listed by itself. */
  under?: string;
  /** The row stands in the group of what needs him: its heading says Needs you, and its right end keeps a slot
   *  for Clear. */
  lifted?: boolean;
}) {
  const [editing, edit] = useState(false);
  const { row, unread, pins } = item;
  tallyRender("activityLine");
  const eta = !offline && !row.heldBy && row.forecast;
  // One number for the words and the bar.
  const percent = estimatedPercent(row, !offline);
  const title = row.title || "Untitled thread";
  const wait = row.wait && causeWords(row.wait, row.model ?? "");
  const batch = !!toggle && item.children.length + item.pending.length > 0;
  const own = threadStateOf(row.status);
  const state = row.needsYou && ["idle", "done", "working", "watching"].includes(own) ? "waiting" : own;
  const marked = ["paused", "stopped", "failed", "waiting", "queued"].includes(state);
  // What it waits on or needs, else where its job stands. Why a batch has no finish is its progress line's to say
  // (`finishOf`), never the words beside a need's mark: Overview's block reads the same for the same master.
  // Where its review stands, worded to the column's width ("Review 2: Opus 8, Astra reading"), in its stage's place.
  const review = useLiveReview(row.ref.host, row.ref.sessionId);
  // A reading seat's minutes move on the minute clock, subscribed only while a seat reads.
  const minute = useMinuteClock(!!review?.seats.some((seat) => seat.state === "reading"));
  const reviewSaid = review && !offline ? reviewLine(review, { short: true, clock: (at) => dayTime(at), now: minute || undefined }) : null;
  const status = wait || (state === "waiting" && (row.askNeed ?? row.raisedNeed ?? row.heldNeed)) || (row.stalled ? "Stalled" : row.phase === "finishing" || row.forecast?.finishing ? "Finishing" : reviewSaid || (eta && stageWords(row.job?.now)) || null);
  const detail = [row.latestStep, row.currentTask].find(
    (line) => line && line !== title && line !== section && line !== STATUS_WORD[state],
  );
  // A card at work says one thing under its name: what holds it (a limit, a stall), else its newest step, else
  // where its job stands. The rest is in the line's tip, and a batch's missing finish is beside its percent.
  // A review in hand is said before its newest step: it is what the row is about while it lasts.
  const said = [wait || (row.stalled ? "Stalled" : null), reviewSaid, detail, status].filter(
    (line): line is string => !!line && line !== title && line !== section,
  );
  const line = said[0];
  const task = line === detail && row.currentTask && row.currentTask !== detail ? row.currentTask : undefined;
  const rest = [task, ...said.slice(1)].filter((each) => each && each !== line);
  const done = finished(item);
  const quiet = dormant(item);
  // A dormant row is its name and when it rested: no step, no model, no clock.
  const ticking = !quiet && clocked(row);
  // A row names the repo it runs in where that is not its heading's, or the LifeOS project it is filed under, else
  // the place no heading gives it. A mark and a name go together: a LifeOS project has no mark of its own.
  const mark = item.mark ?? (item.project ? undefined : place?.mark);
  const project = item.project ?? place?.label;
  const besideTitle = done && !project && !showHost && !ticking;
  const working = !quiet && workOf(item) > 0;
  // A master with no fold says how many threads it ran: beside its time, or under it with the status it ended on.
  const pass = row.isMaster && item.children.length + item.pending.length > 0 ? batchPass(item) : null;
  const ran = quiet && pass && !batch ? passCount(pass) : null;
  const ended = ran && detail && Date.now() - row.updatedAt < RECENT ? detail : null;
  // The percent and the about-time, from the one number the bar reads: on a thread's timer line, on a master's
  // progress line.
  const tasks = tasksOf(item);
  // A master between passes has a count and no pass for a percent to be of: its line says no percent.
  const measured = pass && batch ? passPercent(percent, pass) : percent;
  // What leads a progress line, at its left: a master's threads, a thread's checklist, else its time spent. With
  // none the finish stands beside the working mark, so the line reads as one fact.
  const led = batch || !!tasks || ticking;
  // The percent and one about-time, or that the batch has no finish yet with which thread in the tip: the one
  // reading Overview's block says too (activity/progress.tsx).
  const told = finishOf(row, !offline, Date.now());
  const finish = told ? (
    <FinishWords finish={told} percent={measured} className={"none" in told ? "ml-auto shrink-0" : cn("inline-flex shrink-0 gap-1", led && "ml-auto")} />
  ) : null;
  // Beside a count the line has room for the day alone.
  const finishTime = done && <span className={cn("shrink-0 tabular-nums", !quiet && (!showHost || ticking) && "ml-auto")}>{(ran && !ended ? dayShort : dayTime)(row.updatedAt)}</span>;
  if (editing && rename) return (
    <div className="px-2 py-2" data-thread-row="">
      <InlineRename
        className="text-[13px]"
        value={title}
        onCancel={() => edit(false)}
        onCommit={next => { edit(false); rename(row.ref.sessionId, next); }}
      />
    </div>
  );
  return (
    <>
      <div className={cn("local-entry", clear && "relative")} data-thread-row="" data-dormant={quiet || undefined} data-lifted={lifted || undefined} data-current={current || undefined} data-offline={offline && !showHost || undefined}>
        <ItemButton className="local-thread" data-menu-id={row.ref.sessionId} aria-current={current || undefined} onDoubleClick={() => rename && edit(true)} onClick={() => open(item)}>
          <span className={cn("local-pair local-heading", clear && "pr-7")} data-resting={(!quiet && besideTitle) || undefined}>
            {row.isMaster ? (
              <Star aria-label="Master" className="size-4 shrink-0" />
            ) : (
              <TypeGlyph type={row.threadType} className="size-4" />
            )}
            <TruncateTip text={title}>
              <span className={cn("local-title", unread ? "font-semibold" : quiet ? "font-normal" : "font-medium")}>{title}</span>
            </TruncateTip>
            {/* Clear stands in the model's place on a row that needs him: always in sight, never over a name. */}
            {!quiet && !clear && <ModelMark meta={row} />}
            {!quiet && besideTitle && finishTime}
            {quiet && project && (
              <span className="local-place">
                {mark && <ProjectMark group={mark} size="sm" />}
                <TruncateTip text={project}>
                  <span className="truncate">{project}</span>
                </TruncateTip>
              </span>
            )}
            {ran && !ended && <span className="local-fact">{ran}</span>}
            {quiet && finishTime}
            {quiet && showHost && <HostGlyph environmentId={row.environmentId} />}
          </span>
          <span className="local-details">
            {needs && state !== "waiting" && <StatusMark state="waiting" />}
            {marked ? (
              <>
                {lifted && state === "waiting" ? (status || detail) && (
                  // Under the group's heading the mark and what it needs, whole: the words are the point of the row,
                  // and a row with none adds nothing to its heading.
                  <span className="local-pair local-need">
                    <StatusMark state="waiting" word={false} />
                    <span className="line-clamp-2">{status || detail}</span>
                  </span>
                ) : (
                  <StatusMark {...needMark(state, row.needCleared && !row.needsYou)} detail={status || detail} />
                )}
                {status && detail && detail !== status && <span className="line-clamp-2">{detail}</span>}
              </>
            ) : quiet ? null : (
              line && (
                <Tip label={[line, ...rest].join("\n")}>
                  <span className="truncate" aria-description={rest.join("\n") || undefined}>
                    {line}
                  </span>
                </Tip>
              )
            )}
            {ended && (
              <span className="local-pair">
                <TruncateTip text={ended}>
                  <span className="truncate">{ended}</span>
                </TruncateTip>
                <span className="ml-auto shrink-0">{ran}</span>
              </span>
            )}
            {quiet && showHost && offline && <span>Offline</span>}
            {!batch && (working || ticking || finish || tasks) && (
              // One progress line: the bar across, and under it the working mark, the tasks done or the time
              // spent, then the percent and the about-time.
              <span className="local-meter">
                {percent != null && <Bar percent={percent} />}
                <span className="local-pair">
                  {working && <RunningMark />}
                  {/* A checklist, else the time spent, leads the line; a thread with neither says its finish there. */}
                  {tasks ? <span>{tasks}</span> : ticking ? <Elapsed row={row} /> : working && !finish ? <span>Working</span> : null}
                  {ticking && finishTime}
                  {finish}
                </span>
              </span>
            )}
            {under && (
              <span className="local-pair">
                <Star aria-label="Master" className="size-3.5 shrink-0" />
                <TruncateTip text={under}>
                  <span className="truncate">{under}</span>
                </TruncateTip>
              </span>
            )}
            {!quiet && (project || showHost) && (
              <span className="local-pair">
                {mark && <ProjectMark group={mark} size="sm" />}
                {project && (
                  <TruncateTip text={project}>
                    <span className="truncate text-foreground">{project}</span>
                  </TruncateTip>
                )}
                {showHost && (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1">
                    {offline && "Offline"}
                    <HostGlyph environmentId={row.environmentId} />
                  </span>
                )}
                {!ticking && finishTime}
              </span>
            )}
          </span>
        </ItemButton>
        {batch && pass && (
          // A master's progress: the bar, then the threads of the pass, the percent and the about-time. Nothing else.
          <ItemButton className="local-batch" aria-label={`Threads in ${title}`} aria-expanded={expanded} onClick={() => toggle(item)}>
            {measured != null && <Bar percent={measured} />}
            <span className="local-pair">
              {working && <RunningMark />}
              <span>{passCount(pass)}</span>
              {finish}
              <ChevronRight className={cn(DISCLOSURE_CHEVRON, !finish && "ml-auto", expanded && "rotate-90")} />
            </span>
          </ItemButton>
        )}
        {clear && (
          <span className="absolute top-1.5 right-1.5">
            <ClearNeed targets={clear} title={title} />
          </span>
        )}
      </div>
      {pins.map((seq, index) => (
        <ItemButton key={seq} className="local-toggle pl-8 text-muted-foreground" onClick={() => open(item, seq)}>
          Saved result{pins.length > 1 ? " " + (index + 1) : ""}
        </ItemButton>
      ))}
    </>
  );
}, sameData);
