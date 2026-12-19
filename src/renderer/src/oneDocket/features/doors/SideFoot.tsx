import { useSyncExternalStore } from "react";
import { ACCOUNT_PROVIDERS, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { meterFor, type UsageMeter } from "@server/shared/usageMeter";
import { AwayRow } from "../../../chrome/AwayRow";
import { MeterDetails } from "../../../chrome/UsageMeter";
import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { registry } from "../../../lib/connection";
import { useLimitShown } from "../../../lib/limitShown";
import { sessionStore, useSessionMeta } from "../../../lib/tcserver/store";
import { useSlowClock } from "../../../lib/turnClock";
import { accountsStore, useAccounts } from "../../../stores/accounts";
import { FootMenu } from "./FootMenu";
import { RunningUsage, useRunningLines } from "./RunningUsage";
import type { FramePorts } from "../../ports";

// UsageMeter includes its own LimitStrip. Keep the same meter and details
// here while the only Resume controls live above the pane.
function Usage(props: { provider: AccountProvider; meter: UsageMeter; now: number }) {
  const said = useLimitShown(props.provider) ?? undefined;
  return <MeterDetails {...props} said={said} />;
}

export function SideFoot({ ports }: { ports: FramePorts }) {
  const route = ports.getRoute();
  const id = route.kind === "thread" ? route.thread.sessionId : undefined;
  const meta = useSessionMeta(id);
  const environment = (id && sessionStore.environmentOf(id)) || meta?.environmentId || registry.primary().environmentId;
  const { snapshot } = useAccounts(environment);
  const now = useSlowClock(true);
  const lines = useRunningLines(now);
  const every = useSyncExternalStore(accountsStore.subscribe, accountsStore.all, accountsStore.all);
  const metersOf = (read: AccountsSnapshot) => ACCOUNT_PROVIDERS.flatMap(provider => {
    const meter = meterFor(provider, read, now);
    return meter ? [{ provider, meter, now }] : [];
  });
  // The computer in front reads first. When it reports no account and the lines came from another, the view is that one's, newest first: a press on a line never opens nothing.
  let meters = metersOf(snapshot);
  if (meters.length === 0 && lines.length > 0) {
    const others = [...every.values()].map(state => state.snapshot).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const other of others) {
      meters = metersOf(other);
      if (meters.length > 0) break;
    }
  }
  const usage = (trigger: React.ReactElement) => (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent side="top" align="end" aria-label="Usage" className="max-h-[70vh] w-72 gap-0 overflow-x-hidden overflow-y-auto px-3 py-0">
        {meters.map(row => (
          <div key={row.provider} className="grid gap-3 border-b border-border py-3 last:border-0">
            <Usage {...row} />
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
  return (
    <FootShell
      running={lines.length > 0 && usage(<RunningUsage lines={lines} now={now} />)}
      away={<AwayRow />}
      trailing={<>
        {lines.length === 0 && meters.length > 0 && usage(<Button variant="ghost" size="sm">Usage</Button>)}
        {ports.titleActions && <FootMenu actions={ports.titleActions} />}
      </>}
    />
  );
}

/** The foot's layout: the accounts at work first, read without a press, then the Away row with what trails it. With none at work the quiet word keeps the door to Usage. */
export function FootShell({ running, away, trailing }: { running: React.ReactNode; away: React.ReactNode; trailing: React.ReactNode }) {
  return (
    <div className="one-foot flex flex-col gap-1 border-t border-r border-border bg-sidebar p-1 text-[13px] max-[760px]:[&_button]:min-h-11">
      {running}
      <div className="flex items-center gap-1">
        <div className="one-away min-w-0 flex-1">{away}</div>
        {trailing}
      </div>
    </div>
  );
}
