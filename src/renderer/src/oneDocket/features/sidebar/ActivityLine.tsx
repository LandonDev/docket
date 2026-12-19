import { dueClock, noFinishWords, stageWords, weakRange } from "@shared/etaWords";
import { memo, useState } from "react";
import { InlineRename } from "../../../chrome/WorkspaceSessions";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { Star, ChevronRight } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { cn } from "../../../lib/cn";
import { ItemButton } from "../../../components/ui/item";
import { Tip, TruncateTip } from "../../../components/tip";
import { StatusMark, STATUS_WORD, threadStateOf } from "../../../components/ui/status";
import { dayTime, duration } from "../../../lib/duration";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { causeWords } from "../../../surfaces/threads/master/boardModel";
import { tallyRender } from "../../../lib/devRenders";
import { sameData } from "../../../lib/keptValue";
import type { ActivityHost } from "../activity/activity";
import { ProjectMark } from "../layout/ProjectMark";
import { finished, type Item } from "./scope";

function Counts({ item }: { item: Item }) {
  const { row, children, pending } = item;
  const batch = row.isMaster && children.length + pending.length > 0;
  const total = batch ? children.length + pending.length : row.total;
  const done = batch ? children.filter(finished).length : row.done;
  if (total == null || total <= 0 || done == null) return null;
  const complete = done === total && finished(item);
  if (!batch && complete) return null;
  return (
    <span className="local-pair">
      {!complete && <span className="local-progress" aria-hidden>
        <span style={{ width: Math.min(100, (100 * done) / total) + "%" }} />
      </span>}
      <span>
        {done} of {total} {batch ? (total === 1 ? "thread" : "threads") : total === 1 ? "task" : "tasks"}
      </span>
    </span>
  );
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
  expanded,
  toggle,
  open,
  rename,
}: {
  item: Item;
  offline: boolean;
  current: boolean;
  showHost: boolean;
  section: string;
  /** A thread under this row needs him while the row hides it and its heading does not say so. */
  needs?: boolean;
  expanded: boolean;
  toggle?: (item: Item) => void;
  open: (item: Item, anchor?: number) => void;
  rename?: (id: string, title: string) => void;
}) {
  const [editing, edit] = useState(false);
  const { row, unread, pins } = item;
  tallyRender("activityLine");
  const eta = !offline && !row.heldBy && row.forecast;
  const title = row.title || "Untitled thread";
  const wait = row.wait && causeWords(row.wait, row.model ?? "");
  const batch = !!toggle && item.children.length + item.pending.length > 0;
  const own = threadStateOf(row.status);
  const state = row.needsYou && ["idle", "done", "working", "watching"].includes(own) ? "waiting" : own;
  const marked = ["paused", "stopped", "failed", "waiting", "queued"].includes(state);
  const status = row.heldBy
    ? noFinishWords(row.heldBy)
    : wait || (state === "waiting" && (row.askNeed ?? row.heldNeed)) || (row.stalled ? "Stalled" : row.phase === "finishing" || row.forecast?.finishing ? "Finishing" : (eta && stageWords(row.job?.now)) || null);
  const detail = [row.latestStep, row.currentTask].find(
    (line) => line && line !== title && line !== section && line !== STATUS_WORD[state],
  );
  const lines = new Set([detail, status]);
  lines.delete(title);
  lines.delete(section);
  const done = finished(item);
  const besideTitle = done && !item.project && !showHost && row.activeElapsed == null;
  const finishTime = done && <span className={cn("shrink-0 tabular-nums", (!showHost || row.activeElapsed != null) && "ml-auto")}>{dayTime(row.updatedAt)}</span>;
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
      <div className="local-entry" data-thread-row="" data-current={current || undefined} data-offline={offline && !showHost || undefined}>
        <ItemButton className="local-thread" data-menu-id={row.ref.sessionId} aria-current={current || undefined} onDoubleClick={() => rename && edit(true)} onClick={() => open(item)}>
          <span className="local-pair local-heading" data-resting={besideTitle || undefined}>
            {row.isMaster ? (
              <Star aria-label="Master" className="size-4 shrink-0" />
            ) : (
              <TypeGlyph type={row.threadType} className="size-4" />
            )}
            <TruncateTip text={title}>
              <span className={cn("local-title", unread ? "font-semibold" : "font-medium")}>{title}</span>
            </TruncateTip>
            <ModelMark meta={row} />
            {besideTitle && finishTime}
          </span>
          <span className="local-details">
            {needs && state !== "waiting" && <StatusMark state="waiting" />}
            {marked ? (
              <>
                <StatusMark state={state} detail={status || detail} />
                {status && detail && detail !== status && <span className="line-clamp-2">{detail}</span>}
              </>
            ) : (
              [...lines].map((line) => {
                if (!line) return null;
                const task = line === detail && row.currentTask && row.currentTask !== detail ? row.currentTask : undefined;
                return (
                  <Tip key={line} label={task ? [task, line].join("\n") : line}>
                    <span className="line-clamp-2" aria-description={task}>
                      {line}
                    </span>
                  </Tip>
                );
              })
            )}
            {(row.activeElapsed != null || eta) && (
              <span className="local-pair flex-wrap">
                {row.activeElapsed != null && <span>{duration(row.activeElapsed)}</span>}
                {finishTime}
                {eta && (
                  <span className="ml-auto inline-flex gap-1">
                    {row.estimatedPercent != null && (
                      <strong className="text-foreground">
                        <span className="sr-only">Estimated progress </span>
                        {row.estimatedPercent}%
                      </strong>
                    )}
                    <span>
                      <span className="sr-only">Estimated finish </span>
                      {weakRange(eta, row.job?.weak, Date.now()) || `~${dueClock(eta.at, Date.now())}`}
                    </span>
                  </span>
                )}
              </span>
            )}
            {(item.project || showHost) && (
              <span className="local-pair">
                {item.mark && <ProjectMark group={item.mark} tab={item.markTab} size="sm" />}
                {item.project && (
                  <TruncateTip text={item.project}>
                    <span className="truncate text-foreground">{item.project}</span>
                  </TruncateTip>
                )}
                {showHost && (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1">
                    {offline && "Offline"}
                    <HostGlyph environmentId={row.environmentId} />
                  </span>
                )}
                {row.activeElapsed == null && finishTime}
              </span>
            )}
            {!batch && <Counts item={item} />}
          </span>
        </ItemButton>
        {batch && (
          <ItemButton className="local-batch" aria-label={`Threads in ${title}`} aria-expanded={expanded} onClick={() => toggle(item)}>
            <Counts item={item} />
            <ChevronRight className={cn(DISCLOSURE_CHEVRON, expanded && "rotate-90")} />
          </ItemButton>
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
