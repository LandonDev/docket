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
import { reveal, yields } from "../../../components/ui/reveal";
import { ClearNeed } from "../clearNeed";
import { needMark } from "../needMark";
import { dayTime } from "../../../lib/duration";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { causeWords } from "../../../surfaces/threads/master/boardModel";
import { tallyRender } from "../../../lib/devRenders";
import { sameData } from "../../../lib/keptValue";
import { clocked, type ActivityHost, type NeedTarget } from "../activity/activity";
import { Elapsed } from "../activity/Elapsed";
import { ProjectMark } from "../layout/ProjectMark";
import { batchPass, dormant, finished, passWords, type Item } from "./scope";

function Counts({ item }: { item: Item }) {
  const { row, children, pending } = item;
  if (row.isMaster && children.length + pending.length > 0) {
    const pass = batchPass(item);
    const words = passWords(pass);
    return (
      <span className="local-pair">
        {pass.total > 0 && <span className="local-progress" aria-hidden>
          <span style={{ width: (100 * pass.done) / pass.total + "%" }} />
        </span>}
        <span>{words.count}</span>
        {words.all && <span className="local-all">{words.all}</span>}
      </span>
    );
  }
  const { total, done } = row;
  const rested = finished(item);
  if (total == null || total <= 0 || done == null || (done === total && rested)) return null;
  // A bar is work under way: a thread that rested short of its list keeps the count alone.
  return (
    <span className="local-pair">
      {!rested && <span className="local-progress" aria-hidden>
        <span style={{ width: Math.min(100, (100 * done) / total) + "%" }} />
      </span>}
      <span>
        {done} of {total} {total === 1 ? "task" : "tasks"}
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
  clear,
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
  /** The needs the row's amber mark stands for that he may put away from this window. */
  clear?: readonly NeedTarget[] | null;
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
  const quiet = dormant(item);
  // A dormant row is its name and when it rested: no step, no model, no clock.
  const ticking = !quiet && clocked(row);
  const besideTitle = done && !item.project && !showHost && !ticking;
  const finishTime = done && <span className={cn("shrink-0 tabular-nums", (!showHost || ticking) && "ml-auto")}>{dayTime(row.updatedAt)}</span>;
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
      <div className={cn("local-entry", clear && "group/row relative")} data-thread-row="" data-dormant={quiet || undefined} data-current={current || undefined} data-offline={offline && !showHost || undefined}>
        <ItemButton className="local-thread" data-menu-id={row.ref.sessionId} aria-current={current || undefined} onDoubleClick={() => rename && edit(true)} onClick={() => open(item)}>
          <span className="local-pair local-heading" data-resting={besideTitle || undefined}>
            {row.isMaster ? (
              <Star aria-label="Master" className="size-4 shrink-0" />
            ) : (
              <TypeGlyph type={row.threadType} className="size-4" />
            )}
            <TruncateTip text={title}>
              <span className={cn("local-title", unread ? "font-semibold" : quiet ? "font-normal" : "font-medium")}>{title}</span>
            </TruncateTip>
            {!quiet && <ModelMark meta={row} className={clear ? yields("row") : undefined} />}
            {besideTitle && finishTime}
          </span>
          <span className="local-details">
            {needs && state !== "waiting" && <StatusMark state="waiting" />}
            {marked ? (
              <>
                <StatusMark {...needMark(state, row.needCleared && !row.needsYou)} detail={status || detail} />
                {status && detail && detail !== status && <span className="line-clamp-2">{detail}</span>}
              </>
            ) : quiet ? null : (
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
            {(ticking || eta) && (
              <span className="local-pair flex-wrap">
                <Elapsed row={row} />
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
                    <span className={cn("truncate", !quiet && "text-foreground")}>{item.project}</span>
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
            {!batch && <Counts item={item} />}
          </span>
        </ItemButton>
        {batch && (
          <ItemButton className="local-batch" aria-label={`Threads in ${title}`} aria-expanded={expanded} onClick={() => toggle(item)}>
            <Counts item={item} />
            <ChevronRight className={cn(DISCLOSURE_CHEVRON, expanded && "rotate-90")} />
          </ItemButton>
        )}
        {clear && (
          <span className={cn("absolute top-1.5 right-1.5", reveal("row", { row: true, overlay: true }))}>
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
