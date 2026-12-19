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
import { LINE_COLUMNS, ModelLine, RunningUsage, useRunningLines } from "./RunningUsage";
import { foldLines } from "./usageLines";
import type { FramePorts } from "../../ports";

// UsageMeter includes its own LimitStrip. Keep the same meter and details
// here while the only Resume controls live above the pane.
function Usage(props: { provider: AccountProvider; meter: UsageMeter; now: number }) {
  const said = useLimitShown(props.provider) ?? undefined;
  return <MeterDetails {...props} said={said} />;
}

/** The usage of every provider on one computer, for the view a press opens. */
const metersOf = (read: AccountsSnapshot, now: number) =>
  ACCOUNT_PROVIDERS.flatMap(provider => {
    const meter = meterFor(provider, read, now);
    return meter ? [{ provider, meter, now }] : [];
  });

/**
 * The foot's usage, in one of its two places: the lines of the models at work
 * above the Away row, or the quiet word after it while nothing runs. Each
 * place draws only its own case, so usage is on screen once. The accounts
 * and the clock are read here: a push re-renders this and not the foot.
 */
export function FootUsage({ place, sessionId }: { place: "lines" | "word"; sessionId?: string }) {
  const meta = useSessionMeta(sessionId);
  const environment = (sessionId && sessionStore.environmentOf(sessionId)) || meta?.environmentId || registry.primary().environmentId;
  const { snapshot } = useAccounts(environment);
  const now = useSlowClock(true);
  const lines = useRunningLines(now);
  const every = useSyncExternalStore(accountsStore.subscribe, accountsStore.all, accountsStore.all);
  if ((place === "lines") !== lines.length > 0) return null;
  // The computer in front reads first. When it reports no account and the lines came from another, the view is that one's, newest first: a press on a line never opens nothing.
  let meters = metersOf(snapshot, now);
  if (meters.length === 0 && lines.length > 0) {
    const others = [...every.values()].map(state => state.snapshot).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const other of others) {
      meters = metersOf(other, now);
      if (meters.length > 0) break;
    }
  }
  if (lines.length === 0 && meters.length === 0) return null;
  const { folded } = foldLines(lines);
  return (
    <Popover>
      <PopoverTrigger render={lines.length > 0 ? <RunningUsage lines={lines} now={now} /> : <Button variant="ghost" size="sm">Usage</Button>} />
      <PopoverContent side="top" align="end" aria-label="Usage" className="max-h-[70vh] w-72 gap-0 overflow-x-hidden overflow-y-auto px-3 py-0">
        {folded.length > 0 && (
          <div data-folded className={`${LINE_COLUMNS} border-b border-border py-3`}>
            {folded.map(line => <ModelLine key={`${line.provider}:${line.model}`} line={line} now={now} />)}
          </div>
        )}
        {/* The lines above count the accounts their threads spend from; what follows pools every account. */}
        {lines.length > 0 && meters.length > 0 && <p data-pooled className="pt-3 text-xs text-muted-foreground">All accounts</p>}
        {meters.map(row => (
          <div key={row.provider} className="grid gap-3 border-b border-border py-3 last:border-0">
            <Usage {...row} />
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function SideFoot({ ports }: { ports: FramePorts }) {
  const route = ports.getRoute();
  const sessionId = route.kind === "thread" ? route.thread.sessionId : undefined;
  return (
    <FootShell
      running={<FootUsage place="lines" sessionId={sessionId} />}
      away={<AwayRow />}
      trailing={<>
        <FootUsage place="word" sessionId={sessionId} />
        {ports.titleActions && <FootMenu actions={ports.titleActions} />}
      </>}
    />
  );
}

/** The foot's layout: the models at work first, read without a press, then the Away row with what trails it. With none at work the quiet word keeps the door to Usage. */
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
