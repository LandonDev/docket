import { useMemo, useState, type ReactNode } from "react";
import type { RunningReport, RunningScope } from "@shared/running";
import { Region, useInBones } from "../../../components/bones";
import { useHandIn, useHeldOrder } from "./held";
import { batchesMixed, groupRow, sumLines, threadGroups, type ThreadGroup } from "./model";
import { Headings, PlainLine } from "./rows";
import { GroupLines, toggled } from "./RunningSection";
import { SAMPLE_REPORT } from "./sample";
import { useRunning } from "./useRunning";

const HOST: RunningScope = { host: true };

/**
 * A computer's things in One Docket (docs/agents/what-is-running.md "The screens", look A), under its Load meters
 * on its page: each thread that runs something there, heaviest first, with its things folded under it; then Docket
 * itself and other programs, one line each. A thread's line opens it; its chevron unfolds it.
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
        {report.docket.length ? <PlainLine name="Docket itself" cpu={docket.cpu} memory={docket.memory} /> : null}
        {report.others.length ? <PlainLine name="Other programs" cpu={others.cpu} memory={others.memory} /> : null}
      </ul>
    </div>
  );
}
