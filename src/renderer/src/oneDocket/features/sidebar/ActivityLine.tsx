import { dueClock, noFinishWords } from "@shared/etaWords";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { Star, ChevronRight } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { cn } from "../../../lib/cn";
import { ItemButton } from "../../../components/ui/item";
import { duration } from "../../../lib/duration";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { causeWords } from "../../../surfaces/threads/master/boardModel";
import type { FramePorts } from "../../ports";
import type { ActivityHost } from "../activity/activity";
import { finished, type Item, type Section } from "./scope";

export function statusWord(status: string) {
  return status === "error"
    ? "Failed"
    : status === "waiting"
      ? "Needs you"
      : status.charAt(0).toUpperCase() + status.slice(1);
}

function Counts({ item }: { item: Item }) {
  const { row, children, pending } = item;
  const batch = row.isMaster && children.length + pending.length > 0;
  const total = batch ? children.length + pending.length : row.total;
  const done = batch ? children.filter(finished).length : row.done;
  if (total == null || total <= 0 || done == null) return null;
  return (
    <span className="local-pair">
      <span className="local-segments" aria-hidden style={{ maskSize: 100 / Math.min(total, 48) + "% 100%" }}>
        <span style={{ width: Math.min(100, (100 * done) / total) + "%" }} />
      </span>
      <span>
        {done} of {total} {batch ? (total === 1 ? "thread" : "threads") : total === 1 ? "task" : "tasks"}
      </span>
    </span>
  );
}

export function ActivityLine({
  item,
  host,
  current,
  section,
  expanded,
  toggle,
  open,
}: {
  item: Item;
  host?: ActivityHost;
  current: boolean;
  section: Section;
  expanded: boolean;
  toggle: () => void;
  open: FramePorts["openThread"];
}) {
  const { row, unread, pins } = item;
  const offline = !host || host.state === "offline" || host.state === "stale";
  const eta = !offline && !row.heldBy && row.forecast;
  const title = row.title || "Untitled thread";
  const wait = row.wait && causeWords(row.wait, row.model ?? "");
  const batch = item.children.length + item.pending.length > 0;
  const status = row.heldBy
    ? noFinishWords(row.heldBy)
    : wait ||
      (row.stalled
        ? "Stalled"
        : row.phase === "finishing" || row.forecast?.finishing
          ? "Finishing"
          : ["paused", "stopped", "error", "waiting", "queued"].includes(row.status)
            ? statusWord(row.status)
            : null);
  const detail = [row.latestStep, row.currentTask].find((line) => line && line !== title && line !== section);
  const lines = new Set([detail, status]);
  lines.delete(title);
  lines.delete(section);
  return (
    <>
      <div className="local-entry" data-current={current || undefined}>
        <ItemButton className="local-thread" aria-current={current || undefined} onClick={() => open(row.ref)}>
          <span className="local-pair local-heading">
            {row.isMaster ? (
              <Star aria-label="Master" className="size-4 shrink-0" />
            ) : (
              <TypeGlyph type={row.threadType} className="size-4" />
            )}
            <span className={unread ? "font-semibold" : "font-medium"} title={title}>
              {title}
            </span>
            <ModelMark meta={row} />
          </span>
          <span className="local-details">
            {[...lines].map((line) =>
              line ? (
                <span
                  key={line}
                  className="line-clamp-2"
                  title={
                    line === detail && row.currentTask && row.currentTask !== detail
                      ? [row.currentTask, line].join("\n")
                      : line
                  }
                >
                  {line}
                </span>
              ) : null,
            )}
            {(row.activeElapsed != null || eta) && (
              <span className="local-pair flex-wrap">
                {row.activeElapsed != null && <span>{duration(row.activeElapsed)}</span>}
                {eta && (
                  <span className="ml-auto inline-flex gap-1">
                    {row.estimatedPercent != null && (
                      <strong className="text-foreground">
                        <span className="sr-only">Estimated progress </span>
                        {row.estimatedPercent}%
                      </strong>
                    )}
                    <span>
                      <span className="sr-only">Estimated finish </span>~{dueClock(eta.at, Date.now())}
                    </span>
                  </span>
                )}
              </span>
            )}
            <span className="local-pair">
              {item.project && (
                <span className="truncate text-foreground" title={item.project}>
                  {item.project}
                </span>
              )}
              {offline && <span className="shrink-0">Offline</span>}
              <span className="ml-auto flex min-w-0 max-w-[60%] items-center gap-1">
                <HostGlyph environmentId={row.environmentId} bare />
                <span className="truncate">{host?.name || row.ref.host}</span>
              </span>
            </span>
            {!batch && <Counts item={item} />}
          </span>
        </ItemButton>
        {batch && (
          <ItemButton className="local-batch" aria-label={`Threads in ${title}`} aria-expanded={expanded} onClick={toggle}>
            <Counts item={item} />
            <ChevronRight className={cn(DISCLOSURE_CHEVRON, expanded && "rotate-90")} />
          </ItemButton>
        )}
      </div>
      {pins.map((seq, index) => (
        <ItemButton key={seq} className="local-toggle pl-8 text-muted-foreground" onClick={() => open(row.ref, seq)}>
          Saved result{pins.length > 1 ? " " + (index + 1) : ""}
        </ItemButton>
      ))}
    </>
  );
}
