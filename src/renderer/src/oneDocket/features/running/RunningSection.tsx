import { useCallback, useMemo, useState } from "react";
import { coresFigure, ofWords, sizeWords } from "@shared/hostLoad";
import type { RunningReport, RunningScope, RunningThing } from "@shared/running";
import { HostMarkIcon } from "../../../chrome/HostGlyph";
import { Region, useInBones } from "../../../components/bones";
import { Empty, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { cn } from "../../../lib/cn";
import { hostKind } from "../../../lib/hostPlatform";
import { openHostThread } from "../../../lib/hostThreadOpen";
import { useLinkMay } from "../../../lib/linkMayCore";
import { isMasterThread } from "../../../lib/masterThread";
import type { Session } from "../../../lib/session";
import { useComputerNames } from "../../../lib/settings/computerName";
import { useSessionMetasWhen } from "../../../lib/tcserver/store";
import { terminalChunk } from "../../../surfaces/chunks";
import { Meter } from "../../../surfaces/computers/hostLoads";
import { SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { ActivitySection } from "../../../surfaces/threads/ActivitySection";
import { useHandIn, useHeldOrder } from "./held";
import { batchWords, groupRow, leadWords, shareWords, thingRow, threadGroups, tightLine, totalOf, type ThreadGroup } from "./model";
import { COLUMNS, Headings, ThingRow, ThreadLine } from "./rows";
import { SAMPLE_REPORT } from "./sample";
import { useRunning, type RunningRead } from "./useRunning";

const RunConsole = terminalChunk.surface("RunConsole", <SurfaceSkeleton kind="terminal" label="Loading the output" />);

/**
 * The right panel's Running section in One Docket (docs/agents/what-is-running.md "The screens", look A): what the
 * thread runs on its computer, thing by thing, and what that costs the computer. A thread's section names its
 * computer, its two meters with the thread's share under each, then each thing. A master's says its batch's total
 * and a line per batch thread, which unfolds to that thread's things, on whatever computer each runs.
 *
 * Rows hold still (held.ts): a reading moves a line only past a clear margin, and never while a hand is in the list.
 */
export function RunningSection({ session }: { session: Session }) {
  return isMasterThread(session) ? <BatchRunning session={session} /> : <ThreadRunning session={session} />;
}

/** Why a computer has no answer, in one line; null while it is answering. */
export function awayWords(read: RunningRead, name: string): string | null {
  if (read.state === "out") return `${name} is offline`;
  if (read.state === "old") return `Update Docket on ${name} to see what is running`;
  if (read.state === "silent") return `${name} did not answer`;
  return null;
}

function Away({ children }: { children: string }) {
  return <p className="m-0 px-3 pt-3 text-xs leading-4 text-muted-foreground">{children}</p>;
}

/**
 * A thread on a computer whose Docket is from before the book: the line that says so, over what this seat held
 * before, the thread's Activity, so nothing he had is lost until that computer is updated.
 */
function Before({ threadId, words }: { threadId: string; words: string }) {
  return (
    <div data-running-section="before" className="flex min-h-0 flex-1 flex-col">
      <Away>{words}</Away>
      <ActivitySection threadId={threadId} />
    </div>
  );
}

function Nothing() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Nothing running</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}

const noop = (): void => {};

/** A thread's things on its own computer, and the thread's share of that computer. */
function ThreadRunning({ session }: { session: Session }) {
  const hostId = session.environmentId;
  const scope = useMemo<RunningScope>(() => ({ thread: session.id }), [session.id]);
  const inBones = useInBones();
  const { reads, refresh } = useRunning(inBones ? [] : [hostId], scope);
  const nameOf = useComputerNames();
  const read = reads[0];
  const away = read ? awayWords(read, nameOf(hostId).name) : null;
  if (away) return read?.state === "old" ? <Before threadId={session.id} words={away} /> : <Away>{away}</Away>;
  const report = read?.report;
  return (
    <Region loading={!report} fill label="Loading what is running" bones={() => <ThreadBody report={SAMPLE_REPORT} threadId="sample" hostId={hostId} scope={scope} mayStop={false} onStopped={noop} />}>
      {report ? <ThreadBodyLive report={report} threadId={session.id} hostId={hostId} scope={scope} onStopped={refresh} /> : null}
    </Region>
  );
}

function ThreadBodyLive(props: Omit<Parameters<typeof ThreadBody>[0], "mayStop">) {
  const mayStop = useLinkMay(props.hostId, "running.stop");
  return <ThreadBody {...props} mayStop={mayStop} />;
}

export function ThreadBody({
  report,
  threadId,
  hostId,
  scope,
  mayStop,
  onStopped,
}: {
  report: RunningReport;
  threadId: string;
  hostId: string;
  scope: RunningScope;
  mayStop: boolean;
  onStopped: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const shown = usePaneVisible();
  const hand = useHandIn();
  const { machine, sum } = report;
  const things = useHeldOrder(report.things, thingRow, { cores: machine.cores, memory: machine.memTotal }, hand.held);
  // One function for every row, whatever render made it: a row that did not change is not drawn again.
  const open = useCallback((id: string) => setPicked((was) => (was === id ? null : id)), []);
  if (report.things.length === 0) return <Nothing />;
  const tight = tightLine(report, threadId);
  const share = shareWords("This thread", sum);
  const memoryTight = machine.tight?.what === "memory";
  const cpuTight = machine.tight?.what === "cpu" || machine.tight?.what === "load";
  const chosen = report.things.find((t) => t.id === picked && t.taskId && t.tail) ?? null;
  return (
    <div data-running-section="thread" className="flex min-h-0 flex-1 flex-col">
      <div {...hand.props} className={cn("overflow-x-hidden overflow-y-auto px-1 pt-3", chosen ? "max-h-[55%] shrink-0 border-b border-border pb-2" : "min-h-0 flex-1 pb-3")}>
        <div className="flex flex-col px-2">
          <span className="flex items-center gap-1.5 text-xs leading-4 text-muted-foreground">
            <HostMarkIcon environmentId={hostId} kind={hostKind(report.host.platform)} className="size-3.5" />
            {report.host.name}
          </span>
          {tight ? <p className="m-0 mt-3 text-xs leading-4 text-pretty text-warning">{tight}</p> : null}
          <div className="mt-3 grid grid-cols-2 gap-x-5">
            <Meter
              label="CPU"
              figure={machine.cpu === null ? `${machine.cores} cores` : `${coresFigure(machine.cpu)} of ${machine.cores} cores`}
              tip={null}
              used={machine.cpu === null ? null : machine.cpu / Math.max(1, machine.cores)}
              docket={sum.cpu === null ? null : sum.cpu / Math.max(1, machine.cores)}
              docketWords={share.cpu}
              tight={cpuTight}
            />
            <Meter
              label="Memory"
              figure={ofWords(machine.memUsed, machine.memTotal)}
              tip={null}
              used={machine.memTotal > 0 ? machine.memUsed / machine.memTotal : 0}
              docket={machine.memTotal > 0 ? sum.memory / machine.memTotal : null}
              docketWords={share.memory}
              tight={memoryTight}
            />
          </div>
        </div>
        <Headings className="mt-5" />
        <ul aria-label="Running" className="@container/running m-0 flex list-none flex-col p-0">
          {things.map((thing) => (
            <ThingRow
              key={thing.id}
              thing={thing}
              now={report.at}
              hostId={hostId}
              hostName={report.host.name}
              scope={scope}
              mayStop={mayStop}
              selected={chosen?.id === thing.id}
              onOpen={open}
              onStopped={onStopped}
            />
          ))}
        </ul>
      </div>
      {chosen?.taskId ? <RunConsole key={chosen.id} source={{ sessionId: chosen.threadId, taskId: chosen.taskId }} active={shown} /> : null}
    </div>
  );
}

/** A master's batch on every computer that runs a thread of it, each thread a line that unfolds to its things. */
function BatchRunning({ session }: { session: Session }) {
  const scope = useMemo<RunningScope>(() => ({ batch: session.id }), [session.id]);
  const metas = useSessionMetasWhen(true);
  // The master's own computer and every computer a thread of its batch lives on.
  const hostIds = useMemo(() => {
    const ids = new Set([session.environmentId]);
    for (const meta of metas) if (meta.masterId === session.id && meta.environmentId) ids.add(meta.environmentId);
    return [...ids].sort();
  }, [metas, session.id, session.environmentId]);
  const inBones = useInBones();
  const { reads, refresh } = useRunning(inBones ? [] : hostIds, scope);
  const nameOf = useComputerNames();
  const reports = reads.flatMap((r) => (r.report ? [r.report] : []));
  const waiting = reads.some((r) => r.state === "waiting") && reports.length === 0;
  const away = reads.flatMap((r) => {
    const words = awayWords(r, nameOf(r.hostId).name);
    return words ? [words] : [];
  });
  // The master's own computer cannot say: what this seat held before stands, as for a thread.
  const own = reads.find((r) => r.hostId === session.environmentId);
  if (own?.state === "old" && reports.length === 0) return <Before threadId={session.id} words={awayWords(own, nameOf(own.hostId).name) ?? ""} />;
  return (
    <Region loading={waiting} fill label="Loading what is running" bones={() => <BatchBody reports={[SAMPLE_REPORT]} away={[]} scope={scope} onStopped={noop} />}>
      {waiting ? null : <BatchBody reports={reports} away={away} scope={scope} onStopped={refresh} />}
    </Region>
  );
}

export function BatchBody({ reports, away, scope, onStopped }: { reports: readonly RunningReport[]; away: readonly string[]; scope: RunningScope; onStopped: () => void }) {
  const byWeight = useMemo(() => threadGroups(reports), [reports]);
  const total = totalOf(reports);
  const hand = useHandIn();
  const wholes = useMemo(() => reports.reduce((w, r) => ({ cores: w.cores + r.machine.cores, memory: w.memory + r.machine.memTotal }), { cores: 0, memory: 0 }), [reports]);
  const groups = useHeldOrder(byWeight, groupRow, wholes, hand.held);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(byWeight.slice(0, 1).map((g) => g.key)));
  if (groups.length === 0 && away.length === 0) return <Nothing />;
  // The computer's name under each thread's memory only when the batch spans more than one.
  const several = new Set(groups.map((g) => g.hostId)).size > 1;
  return (
    <div data-running-section="batch" {...hand.props} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1 pt-3 pb-3">
      {away.map((words) => (
        <p key={words} className="m-0 px-2 pb-2 text-xs leading-4 text-muted-foreground">
          {words}
        </p>
      ))}
      {groups.length ? (
        <>
          <Headings />
          <div className={cn(COLUMNS, "px-2 pt-0.5 pb-2.5")}>
            <span className="col-span-2 flex min-w-0 flex-col">
              <span className="text-[13px] leading-5 font-medium">This batch</span>
              <span className="truncate text-xs leading-4 text-muted-foreground">{batchWords(total)}</span>
            </span>
            <span className="text-end text-[13px] leading-5 font-medium tabular-nums">
              {total.cpu === null ? (
                "–"
              ) : (
                <>
                  {coresFigure(total.cpu)}
                  <span className="sr-only"> cores busy</span>
                </>
              )}
            </span>
            <span className="text-end text-[13px] leading-5 font-medium tabular-nums">{sizeWords(total.memory)}</span>
          </div>
          <ul aria-label="Running" className="@container/running m-0 flex list-none flex-col border-t border-border p-0 pt-1">
            {groups.map((group) => (
              <GroupLines
                key={group.key}
                group={group}
                aside={several ? group.hostName : undefined}
                open={open.has(group.key)}
                onFold={() => setOpen((was) => toggled(was, group.key))}
                reports={reports}
                scope={scope}
                frozen={hand.held}
                onStopped={onStopped}
              />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export const toggled = (was: ReadonlySet<string>, key: string): Set<string> => {
  const next = new Set(was);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** A thread's line and, unfolded, its things; the Stop is asked of the computer it runs on. */
export function GroupLines({
  group,
  aside,
  open,
  onFold,
  reports,
  scope,
  frozen,
  onStopped,
  under,
  onOpenThread,
}: {
  group: ThreadGroup;
  aside?: string;
  open: boolean;
  onFold: () => void;
  reports: readonly RunningReport[];
  scope: RunningScope;
  /** A hand is in the list: no row moves. */
  frozen: boolean;
  onStopped: () => void;
  /** The thread's line under its name, where the caller says it; its things' names by default. */
  under?: string;
  /** Opens the thread; on its own computer by default. */
  onOpenThread?: (threadId: string) => void;
}) {
  const mayStop = useLinkMay(group.hostId, "running.stop");
  const report = reports.find((r) => r.host.id === group.hostId);
  const things = useHeldOrder(group.things, thingRow, { cores: report?.machine.cores ?? 0, memory: report?.machine.memTotal ?? 0 }, frozen);
  const now = report?.at ?? 0;
  const words = group.bad ? `${group.bad.name} ended` : (under ?? leadWords(group.things));
  return (
    <ThreadLine
      title={group.title}
      under={words}
      bad={!!group.bad}
      cpu={group.cpu}
      memory={group.memory}
      aside={aside}
      open={open}
      onFold={onFold}
      onOpenThread={() => (onOpenThread ? onOpenThread(group.threadId) : openHostThread(group.threadId, group.hostId))}
    >
      {open
        ? things.map((thing: RunningThing) => (
            <ThingRow key={thing.id} thing={thing} now={now} hostId={group.hostId} hostName={group.hostName} scope={scope} mayStop={mayStop} onStopped={onStopped} indent />
          ))
        : null}
    </ThreadLine>
  );
}
