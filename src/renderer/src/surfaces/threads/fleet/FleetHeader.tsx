import { Fragment } from "react";
import { TruncateTip } from "../../../components/tip";
import { fleetCounts, fleetSentence } from "../../../lib/threads/agents";
import type { SessionMeta } from "../../../lib/tcserver/types";

/** The orchestration thread's header: the goal, and one sentence of what
 *  its agents are doing ("2 working, 1 needs you, 3 done"). The agents
 *  themselves are the right panel's Agents rows. Nothing before the first.
 *  The two lines are a view header's: 14px semibold over 12px (R1-O14). */
export function FleetHeader({ goal, agents }: { goal: string; agents: Pick<SessionMeta, "status">[] }) {
  if (agents.length === 0) return null;
  const parts = fleetSentence(fleetCounts(agents));
  return (
    <div data-slot="fleet-header" className="flex min-w-0 flex-col gap-0.5">
      {goal ? (
        <TruncateTip text={goal}>
          <p className="truncate text-sm leading-5 font-semibold text-foreground">{goal}</p>
        </TruncateTip>
      ) : null}
      <p className="text-xs leading-4 text-muted-foreground tabular-nums">
        {parts.map((p, i) => (
          <Fragment key={p.text}>
            {i > 0 ? ", " : null}
            <span className={p.tone}>{p.text}</span>
          </Fragment>
        ))}
      </p>
    </div>
  );
}
