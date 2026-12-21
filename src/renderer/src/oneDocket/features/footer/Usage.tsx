import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { ACCOUNT_PROVIDERS, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { meterFor, type UsageMeter } from "@server/shared/usageMeter";
import { MeterDetails } from "../../../chrome/UsageMeter";
import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { registry } from "../../../lib/connection";
import { useLimitShown } from "../../../lib/limitShown";
import { desktopOnly } from "../../../lib/nativeWeb";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { sessionStore, useSessionMeta } from "../../../lib/tcserver/store";
import { useSlowClock } from "../../../lib/turnClock";
import { accountsStore, useAccounts } from "../../../stores/accounts";
import { shell } from "../../../stores/shell";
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
  const [open, setOpen] = useState(false);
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
  if (lines.length === 0 && meters.length === 0) {
    // The view goes with its line; held open, it would come back by itself when usage did.
    if (open) setOpen(false);
    return null;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={lines.length > 0 ? <RunningUsage lines={lines} now={now} /> : <Button variant="ghost" size="xs" className="shrink-0 px-2 font-normal text-muted-foreground">Usage</Button>}
      />
      <UsageView lines={lines} meters={meters} now={now} onAccounts={desktopOnly(() => { setOpen(false); shell.openSettings("accounts"); })} />
    </Popover>
  );
}

/**
 * The Usage view a press on the line opens: the folded lines first, then every account's meters, and at its foot the
 * way to Settings › AI accounts. With no `onAccounts` (the web, where that page is not drawn) the foot is not drawn.
 */
export function UsageView({ lines, meters, now, onAccounts }: { lines: readonly RunningLine[]; meters: ReturnType<typeof metersOf>; now: number; onAccounts?: () => void }) {
  const { folded } = foldLines(lines);
  // The view scrolls above its foot and fades the edge it cuts. Opened, the scroller holds the focus, so the keys
  // scroll it and the foot's button never takes the focus and scrolls a long view to its end. It is no tab stop and
  // draws no ring, as the view drew none before it had a control (and its fade would cut one). Left for Settings, the
  // focus stays off the line, whose tip would cover the page.
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const scroller = useRef<HTMLDivElement | null>(null);
  const holdScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el;
      edges(el);
    },
    [edges],
  );
  const leaving = useRef(false);
  const focusOnOpen = () => {
    leaving.current = false;
    return scroller.current;
  };
  const leave = () => {
    leaving.current = true;
    onAccounts?.();
  };
  return (
    <PopoverContent initialFocus={focusOnOpen} finalFocus={() => !leaving.current} side="top" align="end" aria-label="Usage" className="max-h-[70vh] w-72 gap-0 overflow-hidden p-0">
      <div ref={holdScroller} tabIndex={-1} data-usage-scroll className={`min-h-0 overflow-x-hidden overflow-y-auto px-3 outline-none ${OVERFLOW_FADE_Y_EDGE}`}>
        {/* One list in the scroller, so its edges hear every resize of what it holds. */}
        <div>
          {folded.length > 0 && (
            <div data-folded className={`${LINE_COLUMNS} border-b border-border py-3 last:border-0`}>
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
        </div>
      </div>
      {/* Its hairline parts it from the list; its ghost's word stands on the view's text edge. */}
      {onAccounts && (
        <div data-foot className="border-t border-border px-3 py-2">
          <Button variant="ghost" size="xs" className="-mx-2 font-normal text-muted-foreground" onClick={leave}>Manage accounts</Button>
        </div>
      )}
    </PopoverContent>
  );
}
