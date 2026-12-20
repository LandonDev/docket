import { useSyncExternalStore } from "react";
import { ACCOUNT_PROVIDERS, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { meterFor, type UsageMeter } from "@server/shared/usageMeter";
import { MeterDetails } from "../../../chrome/UsageMeter";
import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { registry } from "../../../lib/connection";
import { useLimitShown } from "../../../lib/limitShown";
import { sessionStore, useSessionMeta } from "../../../lib/tcserver/store";
import { useSlowClock } from "../../../lib/turnClock";
import { accountsStore, useAccounts } from "../../../stores/accounts";
import { LINE_COLUMNS, ModelLine, RunningUsage, useRunningLines } from "../doors/RunningUsage";
import { foldLines, type RunningLine } from "../doors/usageLines";

// UsageMeter includes its own LimitStrip. Keep the same meter and details here while the only Resume controls live
// above the pane.
function Meter(props: { provider: AccountProvider; meter: UsageMeter; now: number }) {
  const said = useLimitShown(props.provider) ?? undefined;
  return <MeterDetails {...props} said={said} />;
}

/** The usage of every provider on one computer, for the view a press opens. */
export const metersOf = (read: AccountsSnapshot, now: number) =>
  ACCOUNT_PROVIDERS.flatMap(provider => {
    const meter = meterFor(provider, read, now);
    return meter ? [{ provider, meter, now }] : [];
  });

/**
 * The status line's usage: a line per model at work, read without a press, or the word Usage while none is at
 * work. Either opens the Usage view: the folded lines first, then every account's meters. The accounts and the
 * clock are read here, so an accounts push redraws this and not the line.
 */
export function LineUsage({ sessionId }: { sessionId?: string }) {
  const meta = useSessionMeta(sessionId);
  const environment = (sessionId && sessionStore.environmentOf(sessionId)) || meta?.environmentId || registry.primary().environmentId;
  const { snapshot } = useAccounts(environment);
  const now = useSlowClock(true);
  const lines = useRunningLines(now);
  const every = useSyncExternalStore(accountsStore.subscribe, accountsStore.all, accountsStore.all);
  // The computer in front reads first. When it reports no account and the lines came from another, the view is that
  // one's, newest first: a press on a line never opens nothing.
  let meters = metersOf(snapshot, now);
  if (meters.length === 0 && lines.length > 0) {
    const others = [...every.values()].map(state => state.snapshot).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const other of others) {
      meters = metersOf(other, now);
      if (meters.length > 0) break;
    }
  }
  if (lines.length === 0 && meters.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={lines.length > 0 ? <RunningUsage lines={lines} now={now} /> : <Button variant="ghost" size="xs" className="shrink-0 px-2 font-normal text-muted-foreground">Usage</Button>}
      />
      <UsageView lines={lines} meters={meters} now={now} />
    </Popover>
  );
}

/** The Usage view a press on the line opens: the folded lines first, then every account's meters. */
export function UsageView({ lines, meters, now }: { lines: readonly RunningLine[]; meters: ReturnType<typeof metersOf>; now: number }) {
  const { folded } = foldLines(lines);
  return (
    <PopoverContent side="top" align="end" aria-label="Usage" className="max-h-[70vh] w-72 gap-0 overflow-x-hidden overflow-y-auto px-3 py-0">
      {folded.length > 0 && (
        <div data-folded className={`${LINE_COLUMNS} border-b border-border py-3`}>
          {folded.map(line => <ModelLine key={`${line.provider}:${line.model}`} line={line} now={now} />)}
        </div>
      )}
      {/* The folded lines above count the accounts their threads spend from; what follows pools every account. With
          nothing above it, the label would head the view alone, so it goes. */}
      {folded.length > 0 && meters.length > 0 && <p data-pooled className="pt-3 text-xs text-muted-foreground">All accounts</p>}
      {meters.map(row => (
        <div key={row.provider} className="grid gap-3 border-b border-border py-3 last:border-0">
          <Meter {...row} />
        </div>
      ))}
    </PopoverContent>
  );
}
