import { useState } from "react";
import { COMPACTING_WORDS } from "@shared/statusWords";
import { BusyLabel, Button } from "../components/ui/button";
import { cn } from "../lib/cn";
import { useContextRead, useContextReading, type ContextCache } from "../lib/contextCache";
import { COMPACT_OFFER_PERCENT, COMPACT_WORDS, contextPercent, contextRatio, contextTone, formatTokens, type CompactState, type ContextUsage } from "../lib/contextUsage";
import { timeAgo } from "../lib/duration";
import { SwapIcon } from "../motion/IconSwap";
import { FoldVertical } from "./icons";
import { menuChunk } from "../surfaces/chunks";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { ROW_CONTROL } from "./composerRow";
import type { ContextBreakdown } from "./ContextBreakdown";
import { LazyPopover, type FocusTarget } from "./menuRows";

const SIZE = 14;
const STROKE = 2;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Rows a memory or MCP list shows before "+N more". */
/**
 * The composer's context meter (docs/LAYOUT.md "Composer"): how full the
 * thread's context window is, as a 14px ring and the percent (a Work row:
 * the tokens of the window, "312K of 1M"), muted until it nears the
 * compaction point and amber from there (`contextTone`), a spinner while the
 * harness compacts, and when it last did in the tooltip. Drawn only once the harness has reported both halves: Cursor's
 * stream carries no usage, and a ring guessing at a number is worse than
 * none. A click opens the harness's breakdown (categories, memory files, MCP
 * tools) through the shared `session.context` cache, polled only while the
 * popover is open and the turn has settled, and the Compact on offer in the row's words.
 */
export function ContextMeter({
  sessionId,
  usage,
  busy = false,
  compacting = false,
  compact,
  finalFocus,
  tokens = false,
  compactedAt = null,
  harness,
  ceiling,
  cache,
  roomy = false,
}: {
  /** The thread; with `cache`, the key that cache reads by. */
  sessionId: string;
  usage?: ContextUsage;
  busy?: boolean;
  compacting?: boolean;
  /** The Compact on offer, which the popover's foot says by its state, as the row's button does. */
  compact?: CompactOffer | null;
  /** Where the focus goes when the popover closes: the composer's field. */
  finalFocus?: FocusTarget;
  /** The words are the tokens of the window, not the percent. */
  tokens?: boolean;
  /** When the thread last compacted. */
  compactedAt?: number | null;
  /** The thread's harness: one that never compacts by itself keeps the plain fill (`contextTone`). */
  harness?: string;
  /** The most tokens the thread holds before it compacts, when that is under its window's own point. */
  ceiling?: number;
  /** Where the breakdown is read from when it is no thread's `session.context` (the sister's, by her master). */
  cache?: ContextCache;
  /** The row has room for the words in a narrow box (the sister's: fixed words stand in the mode's seat and give way
   *  first), so they stay down to 18rem instead of 25rem. */
  roomy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const reading = useContextReading(sessionId, open && !busy, cache);
  const { read, retry } = useContextRead(sessionId, cache);
  const ratio = contextRatio(usage);
  if (!usage?.window || ratio === null) return null;
  const percent = contextPercent(usage);
  const tone = contextTone(usage.used, usage.window, harness, ceiling);
  const ofWindow = `${formatTokens(usage.used)} of ${formatTokens(usage.window)}`;
  const ago = compactedAt ? timeAgo(compactedAt) : null;
  const warn = tone === "text-warning";
  const trigger = (
    <Button
      variant="ghost"
      size="xs"
      aria-label={`Context ${percent}% full`}
      data-context-meter
      data-tone={warn ? "warning" : "muted"}
      className={cn(
        ROW_CONTROL,
        "shrink-0 gap-1",
        tone,
        warn && "hover:text-warning aria-expanded:text-warning",
      )}
    >
      {/* Ring and spinner cross over in one 14px box, as every glyph that changes state does. */}
      <span className="grid size-3.5 shrink-0 place-items-center">
        <SwapIcon state={compacting ? "compacting" : "ring"}>
          {compacting ? <span role="status" aria-label={COMPACTING_WORDS}><BusyLabel busy label="" /></span> : <ContextRing ratio={ratio} />}
        </SwapIcon>
      </span>
      <span className={cn("tabular-nums", roomy ? "@max-[18rem]/composer-bar:hidden" : "@max-[25rem]/composer-bar:hidden")}>{tokens ? ofWindow : `${percent}%`}</span>
    </Button>
  );
  const foot = compact
    ? {
        state: compact.state,
        pending: !!compact.pending,
        onPress: () => {
          setOpen(false);
          void Promise.resolve(compact.press()).catch(() => {});
        },
      }
    : undefined;
  return (
    <LazyPopover
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      tip={{ label: compacting ? COMPACTING_WORDS : `${ofWindow} tokens${ago ? `, compacted ${ago === "now" ? "just now" : `${ago} ago`}` : ""}` }}
      side="top"
      align="end"
      label="Context"
      finalFocus={finalFocus}
      className="w-80 gap-0 p-3"
    >
      <Breakdown reading={reading} read={read} onRetry={retry} usage={usage} busy={busy} compacting={compacting} compact={compacting ? undefined : foot} />
    </LazyPopover>
  );
}

/** The Compact a thread offers (`compactState`, lib/contextUsage.ts) and what a press does: compact now (a rejection
 *  is a failure), queue /compact (false: refused) or take the queued one back. */
export type CompactOffer = { state: CompactState; press: () => Promise<unknown> | boolean; pending?: boolean };

/**
 * Compact in one press, first of the row's right-hand controls (docs/LAYOUT.md "Composer"): drawn past
 * `COMPACT_OFFER_PERCENT`, only where the meter is, in the meter's ink, its word the state's (`COMPACT_WORDS`). At rest
 * "Compact" compacts now; mid-turn "Queue compact" queues /compact behind the turn, which runs as soon as the turn ends,
 * into a wait on background work too; "Compact queued" stays while it waits, and a press takes it back. It gives way
 * to the meter's spinner while the harness compacts, and after a "Compact" press until the harness starts or the
 * level moves. Its width changes move nothing: the right-hand controls hang from the row's end and it is the first.
 */
export function CompactNow({ usage, compacting = false, offer, ceiling }: { usage?: ContextUsage; compacting?: boolean; offer?: CompactOffer | null; ceiling?: number }) {
  // The level a "Compact" press was made at: it holds the button away until the harness compacts or the level moves.
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  if (pressedAt !== null && (compacting || usage?.used !== pressedAt)) setPressedAt(null);
  const percent = contextPercent(usage);
  if (!usage?.window || percent === null || !offer || compacting || pressedAt !== null) return null;
  if (offer.state !== "queued" && percent <= COMPACT_OFFER_PERCENT) return null;
  const state = offer.state;
  const words = COMPACT_WORDS[state];
  const warn = contextTone(usage.used, usage.window, undefined, ceiling) === "text-warning";
  const press = () => {
    if (offer.state === "now") {
      setPressedAt(usage.used);
      Promise.resolve(offer.press()).catch(() => setPressedAt(null));
    } else void offer.press();
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            aria-label={words.label}
            data-compact-now={state}
            disabled={!!offer.pending}
            onClick={press}
            className={cn(
              ROW_CONTROL,
              "shrink-0 transition-[background-color,color,opacity] starting:opacity-0 disabled:opacity-100 @max-[16rem]/composer-bar:px-1.5",
              warn && "text-warning hover:text-warning",
            )}
          />
        }
      >
        {/* Under 16rem the words give way to the thread menu's Compact glyph, so the narrowest row keeps the press. */}
        <span className="@max-[16rem]/composer-bar:hidden">{words.label}</span>
        <FoldVertical className="size-3.5 @min-[16rem]/composer-bar:hidden" aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{words.hint}</TooltipContent>
    </Tooltip>
  );
}

/** The 14px ring: a 25% track and the filled arc, both in the current colour. */
export function ContextRing({ ratio, className }: { ratio: number; className?: string }) {
  const fill = Math.max(0, Math.min(1, ratio));
  return (
    <svg
      width={SIZE}
      height={SIZE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      aria-hidden
      data-context-ring
      className={cn("shrink-0", className)}
    >
      <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="currentColor" strokeWidth={STROKE} opacity={0.25} />
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - fill)}
        transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
      />
    </svg>
  );
}

/** The popover's body (chrome/ContextBreakdown.tsx) rides the menu chunk with the popover that draws it: it is
 *  rendered only while that popover is open, so the chunk is in by then and the first paint carries neither. */
function Breakdown(props: Parameters<typeof ContextBreakdown>[0]) {
  const Body = menuChunk.loaded();
  return Body ? <Body.ContextBreakdown {...props} /> : null;
}
