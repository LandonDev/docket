import { useMemo, useState, type ReactNode } from "react";
import type { RunningReport, RunningScope, RunningService } from "@shared/running";
import { Region, useInBones } from "../../../components/bones";
import { useLinkMay } from "../../../lib/linkMayCore";
import { useHandIn, useHeldOrder } from "./held";
import { batchesMixed, groupRow, serviceRow, servicesHeld, sumLines, threadGroups, type ThreadGroup } from "./model";
import { Headings, PlainLine, ThingRow, ThreadLine } from "./rows";
import { GroupLines, toggled } from "./RunningSection";
import { SAMPLE_REPORT } from "./sample";
import { useRunning } from "./useRunning";

const HOST: RunningScope = { host: true };

/**
 * A computer's things in One Docket (docs/agents/what-is-running.md "The screens", look A), under its Load meters
 * on its page: each thread that runs something there, heaviest first, with its things folded under it; then this
 * user's services, folded under one line; then Docket itself and other programs, one line each. A thread's
 * line opens it; its chevron unfolds it.
 *
 * A computer that cannot answer `running.get` (a Docket from before it, or one that went quiet) keeps `fallback`,
 * the list its page held before, so no computer shows meters with nothing under them.
 */
export function ComputerRunning({ environmentId, onOpenThread, fallback }: { environmentId: string; onOpenThread: (threadId: string) => void; fallback: ReactNode }) {
  const inBones = useInBones();
  const { reads, refresh } = useRunning(inBones ? [] : [environmentId], HOST);
  const read = reads[0];
  if (read && read.state !== "ok" && read.state !== "waiting") return <>{fallback}</>;
  return (
    <Region loading={!read?.report} label="Loading what is running" className="mt-6" bones={() => <ComputerBody report={SAMPLE_REPORT} onStopped={noop} />}>
      {read?.report ? <ComputerBody report={read.report} onStopped={refresh} onOpenThread={onOpenThread} /> : null}
    </Region>
  );
}

const noop = (): void => {};

/** The few lines unfolded at first: those that ended badly or hold what is tight, else the heaviest. */
export function firstOpen(groups: readonly ThreadGroup[], report: Pick<RunningReport, "machine">): Set<string> {
  const culprit = report.machine.tight?.culprit?.threadId;
  const marked = groups.filter((g) => g.bad || (culprit && g.things.some((t) => t.threadId === culprit)));
  return new Set((marked.length ? marked : groups.slice(0, 1)).slice(0, 3).map((g) => g.key));
}

/**
 * A thread's line under its name on a computer's page: "In Shop launch, at rest". The batch is named only where the
 * page holds lines of more than one (`mixed`): said under every line of one batch it would be the same words
 * twenty times. With nothing to say, the caller says the thread's things.
 */
export function threadUnder(group: ThreadGroup, mixed: boolean): string | undefined {
  const words = [mixed && group.batch ? `In ${group.batch}` : null, group.resting ? "at rest" : null].filter(Boolean).join(", ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : undefined;
}

export function ComputerBody({ report, onStopped, onOpenThread }: { report: RunningReport; onStopped: () => void; onOpenThread?: (threadId: string) => void }) {
  const reports = useMemo(() => [report], [report]);
  const byWeight = useMemo(() => threadGroups(reports), [reports]);
  const hand = useHandIn();
  const groups = useHeldOrder(byWeight, groupRow, { cores: report.machine.cores, memory: report.machine.memTotal }, hand.held);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => firstOpen(byWeight, report));
  const mixed = batchesMixed(groups);
  const docket = sumLines(report.docket);
  const others = sumLines(report.others);
  return (
    <div data-running-computer {...hand.props} className="flex flex-col">
      <Headings className="-mx-2" />
      <ul aria-label="Running" className="@container/running -mx-2 my-0 flex list-none flex-col p-0">
        {groups.map((group) => (
          <GroupLines
            key={group.key}
            group={group}
            under={group.bad ? undefined : threadUnder(group, mixed)}
            open={open.has(group.key)}
            onFold={() => setOpen((was) => toggled(was, group.key))}
            reports={reports}
            scope={HOST}
            frozen={hand.held}
            onStopped={onStopped}
            onOpenThread={onOpenThread}
          />
        ))}
        {report.services?.length ? <ServiceLines services={report.services} report={report} frozen={hand.held} onStopped={onStopped} /> : null}
        {report.docket.length ? <PlainLine name="Docket itself" cpu={docket.cpu} memory={docket.memory} /> : null}
        {report.others.length ? <PlainLine name="Other programs" cpu={others.cpu} memory={others.memory} /> : null}
      </ul>
    </div>
  );
}

/** What this user's services hold, as one line that unfolds to them, each with its Stop: no thread is left to end them. */
function ServiceLines({ services, report, frozen, onStopped }: { services: readonly RunningService[]; report: RunningReport; frozen: boolean; onStopped: () => void }) {
  const [open, setOpen] = useState(false);
  const mayStop = useLinkMay(report.host.id, "running.stop");
  const rows = useHeldOrder(services, serviceRow, { cores: report.machine.cores, memory: report.machine.memTotal }, frozen);
  const { cpu, memory } = sumLines(services);
  return (
    <ThreadLine title="Services" under={servicesHeld(services)} bad={false} cpu={cpu} memory={memory} open={open} onFold={() => setOpen(!open)}>
      {rows.map((service) => (
        <ThingRow key={service.id} thing={service} now={report.at} hostId={report.host.id} hostName={report.host.name} scope={HOST} mayStop={mayStop} onStopped={onStopped} indent />
      ))}
    </ThreadLine>
  );
}
