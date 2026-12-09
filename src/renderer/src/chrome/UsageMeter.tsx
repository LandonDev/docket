import { registry } from "../lib/connection";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/lazy-menus";
import { Progress } from "../components/ui/progress";
import { TOOLTIP_CLOSE_DELAY, TOOLTIP_DELAY } from "../components/ui/tooltip";
import { HarnessIcon } from "./HarnessIcon";
import { useSlowClock } from "../lib/turnClock";
import { limitHeld, useLimitShown } from "../lib/limitShown";
import { useSessionMetasWhere } from "../lib/tcserver/metaSelect";
import { sessionStore, useSessionMeta } from "../lib/tcserver/store";
import { useAccounts } from "../stores/accounts";
import { limitStripChunk } from "../surfaces/chunks";
import { ACCOUNT_PROVIDERS, type AccountProvider } from "@server/shared/accounts";
import { PROVIDER_NAME, isLow, meterFor, sameReset, untilShort, untilWords, type UsageMeter as Meter } from "@server/shared/usageMeter";

const LimitStrip = limitStripChunk.surface("LimitStrip");

/**
 * The rail's foot: one row per provider with accounts, the pooled share left
 * across every account routing could pick and when more comes back. No
 * account is named; the popover lists the windows. It reads the accounts of
 * the active thread's host, else this machine's, and moves on the accounts
 * push alone. While a thread is stopped on a usage limit, on any host, the
 * limits strip sits under its provider's row (chrome/LimitStrip.tsx), and
 * the row leaves a reset the strip names to it.
 */
export function UsageMeter({ sessionId }: { sessionId?: string }) {
  const now = useSlowClock(true);
  const meta = useSessionMeta(sessionId);
  const environmentId =
    (sessionId ? sessionStore.environmentOf(sessionId) : undefined) ??
    meta?.environmentId ??
    registry.primary().environmentId;
  const { snapshot } = useAccounts(environmentId);
  const stopped = useSessionMetasWhere(limitHeld).length > 0;
  const rows = ACCOUNT_PROVIDERS.flatMap((provider) => {
    const meter = meterFor(provider, snapshot, now);
    return meter || stopped ? [{ provider, meter }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <div role="group" aria-label="Usage" className="flex shrink-0 flex-col px-2 pb-2">
      {rows.map(({ provider, meter }) => (
        <ProviderRows key={provider} provider={provider} meter={meter} now={now} stopped={stopped} />
      ))}
    </div>
  );
}

/**
 * One provider's place in the foot: its usage row, and under it the limits
 * strip while a thread is stopped. A strip with no row over it (the stops
 * are another host's, and this one holds no account of the provider) gets
 * a still head, so the provider's glyph names its block.
 */
function ProviderRows({ provider, meter, now, stopped }: { provider: AccountProvider; meter: Meter | null; now: number; stopped: boolean }) {
  const said = useLimitShown(provider);
  return (
    <>
      {meter ? <MeterRow provider={provider} meter={meter} now={now} said={said ?? undefined} /> : said ? <StripHead provider={provider} /> : null}
      {stopped ? <LimitStrip provider={provider} /> : null}
    </>
  );
}

/** The head of a strip whose provider has no account here: the row's glyph and empty track at the row's size, with
 *  nothing to open and no report to wait for, so it is no button and says only whose usage this is. */
export function StripHead({ provider }: { provider: AccountProvider }) {
  return (
    <div role="img" aria-label={`${PROVIDER_NAME[provider]} usage`} data-provider={provider} className="@container/railrow flex h-7 w-full items-center gap-2 px-3">
      <HarnessIcon harness={provider} className="size-4 shrink-0 text-muted-foreground" />
      <Progress value={null} fill="muted" aria-hidden className="w-20 shrink-0 @max-[15rem]/railrow:w-14" />
    </div>
  );
}

interface MeterProps {
  provider: AccountProvider;
  meter: Meter;
  now: number;
  /** The resets the limits strip under this row names: the row does not say one of them again. */
  said?: readonly number[];
}

const percent = (share: number): number => Math.round(share * 100);
const future = (at: number | null, now: number): at is number => at !== null && at > now;
const fillOf = (share: number | null) => (isLow(share) ? "warning" : "muted");

function MeterRow(props: MeterProps) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={TOOLTIP_DELAY}
        closeDelay={TOOLTIP_CLOSE_DELAY}
        render={<MeterRowView {...props} />}
      />
      <PopoverContent side="right" align="end" className="w-64 gap-3 p-3">
        <MeterDetails {...props} />
      </PopoverContent>
    </Popover>
  );
}

/** A pay-as-you-go row (Meta's keys): no share to draw, only the limit while every key is throttled. */
const shareless = (meter: Meter): boolean => meter.share === null && meter.limited !== null;

/** A time still ahead that the strip under the row does not already name: the row says it, seen and read aloud alike. */
const unsaidOf = ({ now, said }: Pick<MeterProps, "now" | "said">) => (at: number | null): at is number =>
  future(at, now) && !said?.some((reset) => sameReset(reset, at));

function rowLabel({ provider, meter, now, said }: MeterProps): string {
  const unsaid = unsaidOf({ now, said });
  const name = `${PROVIDER_NAME[provider]} usage`;
  if (meter.limited && meter.share === null) return `${name}, ${unsaid(meter.limited.until) ? `limited for ${untilWords(meter.limited.until, now)}` : "limited"}`;
  if (meter.share === null) return `${name}, no report yet`;
  const parts = [name, `${percent(meter.share)}% left`];
  if (meter.limited) parts.push(unsaid(meter.limited.until) ? `limited for ${untilWords(meter.limited.until, now)}` : "limited");
  else if (unsaid(meter.resetsAt)) parts.push(`refills in ${untilWords(meter.resetsAt, now)}`);
  return parts.join(", ");
}

/** The rail row: glyph, the pooled bar, then the refill time or the limit. */
export function MeterRowView({ provider, meter, now, said, ...trigger }: MeterProps & React.ComponentProps<"button">) {
  const unsaid = unsaidOf({ now, said });
  // The strip under the row already calls him, in amber, with its press: the row's Limited steps back.
  const until = meter.limited?.until ?? null;
  const stripSaysIt = !!said?.some((reset) => sameReset(reset, until));
  return (
    <Button
      variant="ghost"
      // A ghost button on the chrome: the hovered group's step in light, as the rail rows above it; dark's 7% is held (`chrome-hover-ghost`).
      className="@container/railrow h-7 w-full justify-start gap-2 rounded-md px-3 font-normal hover:bg-chrome-hover-ghost aria-expanded:bg-chrome-hover-ghost"
      aria-label={rowLabel({ provider, meter, now, said })}
      data-provider={provider}
      {...trigger}
    >
      <HarnessIcon harness={provider} className="size-4 shrink-0 text-muted-foreground" />
      {shareless(meter) ? (
        // The bar's place kept empty, so Limited lines up with the other rows' times.
        <span aria-hidden className="w-20 shrink-0 @max-[15rem]/railrow:w-14" />
      ) : (
        <Progress
          value={meter.share === null ? null : percent(meter.share)}
          fill={fillOf(meter.share)}
          aria-label={`${PROVIDER_NAME[provider]} usage left`}
          className="w-20 shrink-0 @max-[15rem]/railrow:w-14"
        />
      )}
      {meter.limited ? (
        <span data-meter-limited className="flex min-w-0 gap-1 text-xs whitespace-nowrap tabular-nums">
          <span className={stripSaysIt ? "font-medium text-muted-foreground" : "font-medium text-warning"}>Limited</span>
          {unsaid(meter.limited.until) ? <span className="text-muted-foreground">{untilShort(meter.limited.until, now)}</span> : null}
        </span>
      ) : unsaid(meter.resetsAt) ? (
        <span className="min-w-0 truncate text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          in {untilShort(meter.resetsAt, now)}
        </span>
      ) : null}
    </Button>
  );
}

const roomWords = (n: number): string =>
  n === 0 ? "No account with room" : n === 1 ? "1 account with room" : `${n} accounts with room`;

/** The popover's body: the provider's share, one row per usage window, and how many accounts have room. */
export function MeterDetails({ provider, meter, now }: MeterProps) {
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-medium text-foreground">{PROVIDER_NAME[provider]}</span>
        {meter.share !== null ? (
          <span className="text-muted-foreground tabular-nums">{percent(meter.share)}% left</span>
        ) : null}
      </div>
      {shareless(meter) && meter.limited ? (
        <p className="text-xs text-warning">
          {future(meter.limited.until, now) ? `Every key limited for ${untilShort(meter.limited.until, now)}` : "Every key limited"}
        </p>
      ) : meter.share === null ? (
        <p className="text-xs text-muted-foreground">No usage reported yet</p>
      ) : (
        <>
          {/* Three columns shared down the popover: the window's name, then when it refills and the share left,
              each right-aligned in tabular figures, so every time and every share starts on one edge. The bar
              spans all three under its row. */}
          <div data-windows className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2 gap-y-3">
            {meter.windows.map((w) => (
              <div key={w.label} data-window={w.label} className="col-span-full grid grid-cols-subgrid items-baseline gap-y-1">
                <span className="min-w-0 truncate text-[13px] text-foreground">{w.name}</span>
                <span data-window-reset className="text-end text-xs text-muted-foreground tabular-nums">
                  {future(w.resetsAt, now) ? `in ${untilShort(w.resetsAt, now)}` : null}
                </span>
                <span data-window-share className="text-end text-[13px] text-foreground tabular-nums">
                  {percent(w.share)}% left
                </span>
                <Progress className="col-span-full" value={percent(w.share)} fill={fillOf(w.share)} aria-label={`${w.name} left`} />
              </div>
            ))}
          </div>
          {meter.limited ? (
            <p className="mt-1 text-xs text-warning">
              {future(meter.limited.until, now) ? `Limited for ${untilShort(meter.limited.until, now)}` : "Limited"}
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">{roomWords(meter.withRoom)}</p>
          )}
        </>
      )}
    </>
  );
}
