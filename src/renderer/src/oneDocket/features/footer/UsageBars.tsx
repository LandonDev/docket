import { useState, type KeyboardEvent } from "react";
import { PROVIDER_NAME } from "@server/shared/usageMeter";
import { sumLow, type ProviderSum, type UsagePart, type UsageSum } from "@server/shared/usageSum";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Progress } from "../../../components/ui/progress";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { foldRows, leftOutWords, outWords, rowSaid, sumWords, whenWords } from "./usageWords";

/** A usage bar's track is a wash of foreground, not the muted fill, so it holds on a button's hovered and open ground, which muted matches in dark; and it stands still, since a push moves it all day. */
const STILL_BAR = "[&_[data-slot=progress-track]]:bg-(--track) [&_[data-slot=progress-indicator]]:transition-none";
const fillOf = (warn: boolean) => (warn ? "warning" : "muted");
const filled = (sum: UsageSum) => (sum.used / sum.whole) * 100;
/** Amber is for a provider as a whole: under a tenth of it left, or no account with room. */
const warns = ({ week, out }: ProviderSum) => out !== null || (week !== null && sumLow(week));

/**
 * Usage on the status line, without a press: per provider its mark, one bar of every account added up, and what is
 * used of the whole; with no room on any account, that and when the next one refills. One button, so a press opens
 * the Usage view.
 */
export function UsageLine({ rows, now, ...trigger }: { rows: readonly ProviderSum[]; now: number } & React.ComponentProps<"button">) {
  const { shown, folded } = foldRows(rows);
  const said = [...shown, ...folded].map(row => rowSaid(row, now));
  return (
    <Tip side="top" label={<span className="grid gap-0.5 text-start tabular-nums">{said.map(text => <span key={text}>{text}</span>)}</span>}>
      <Button
        variant="ghost"
        size="xs"
        data-usage-line
        aria-label={`Usage: ${said.join(". ")}`}
        className="min-w-0 shrink gap-4 px-2 font-normal hover:bg-chrome-hover-ghost aria-expanded:bg-chrome-hover-ghost"
        {...trigger}
      >
        {shown.map(row => (
          <span key={row.provider} data-provider={row.provider} className={`flex items-center gap-1.5 tabular-nums ${warns(row) ? "text-warning" : "text-muted-foreground"}`}>
            <HarnessIcon harness={row.provider} className="size-4 text-muted-foreground" />
            <Progress aria-hidden className={`one-usage-bar [&_[data-slot=progress-track]]:h-1.5 ${STILL_BAR}`} value={filled(row.week)} fill={fillOf(warns(row))} />
            <span data-sum className="one-usage-sum">{sumWords(row.week)}</span>
            {row.out && <span data-out className="ms-1">{outWords(row.out, now)}</span>}
          </span>
        ))}
        {/* The count warns for a provider it hides. */}
        {folded.length > 0 && <span data-more className={`tabular-nums ${folded.some(warns) ? "text-warning" : "text-muted-foreground"}`}>+{folded.length}</span>}
      </Button>
    </Tip>
  );
}

/** One account's words: its plan, what it has used of its own window, and when that refills. */
function partFacts(part: UsagePart, now: number): string[] {
  const plan = part.plan ?? "Plan not known";
  const resets = whenWords(part.resetsAt, now);
  return [
    part.sizeUnknown && part.plan ? `${plan}, size not known` : plan,
    `${Math.round(part.used * 100)}% used${resets ? `, resets ${resets}` : ""}`,
  ];
}

/** Every account on one bar: a segment as long as its plan counts, filled by its use. One tab stop; the arrow keys walk it. */
function PartsBar({ sum, warn, label, now }: { sum: UsageSum; warn: boolean; label: string; now: number }) {
  const [stop, setStop] = useState(0);
  const { parts } = sum;
  const at = Math.min(stop, parts.length - 1);
  const walk = (event: KeyboardEvent<HTMLElement>) => {
    const next = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: parts.length - 1 } as Record<string, number>)[event.key];
    if (next === undefined) return;
    event.preventDefault();
    (event.currentTarget.children[next] as HTMLElement | undefined)?.focus();
  };
  const ink = warn ? "bg-warning" : "bg-muted-foreground group-hover/part:bg-foreground group-focus-visible/part:bg-foreground";
  return (
    <TooltipProvider>
      <div role="group" aria-label={label} data-parts className="flex h-5 gap-px" onKeyDown={walk}>
        {parts.map((part, index) => {
          const facts = partFacts(part, now);
          return (
            <Tip key={part.id} side="top" label={<span className="grid gap-0.5 text-start tabular-nums"><span className="font-medium">{part.name}</span>{facts.map(fact => <span key={fact}>{fact}</span>)}</span>}>
              <span
                role="img"
                tabIndex={index === at ? 0 : -1}
                aria-label={[part.name, ...facts].join(", ")}
                data-part
                onFocus={() => setStop(index)}
                className="group/part focus-ring flex min-w-1 basis-0 items-center"
                style={{ flexGrow: part.weight }}
              >
                <span className="h-2.5 w-full overflow-hidden bg-(--track) group-first/part:rounded-s-full group-last/part:rounded-e-full">
                  <span className={`block h-full ${ink}`} style={{ width: `${part.used * 100}%` }} />
                </span>
              </span>
            </Tip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}

/** One provider in the Usage view: its week with every account on it, then its 5 hours and each model cap in use, added up on their own. */
export function ProviderUsage({ row, now }: { row: ProviderSum; now: number }) {
  const { provider, week, hours, caps, out, leftOut, sizeUnknown } = row;
  const name = PROVIDER_NAME[provider];
  const warn = warns(row);
  const others = [...(hours ? [hours] : []), ...caps];
  const refill = week && !out ? whenWords(week.resetsAt, now) : null;
  const notes = [
    refill && `Next refill ${refill}`,
    leftOutWords(leftOut),
    sizeUnknown > 0 ? `Plan size not known for ${sizeUnknown} account${sizeUnknown === 1 ? "" : "s"}` : null,
    !week && others.length === 0 && !leftOut.signedOut ? "No usage reported yet" : null,
  ].filter(note => note !== null);
  return (
    <section data-usage={provider} aria-label={name} className="border-b border-border py-3 last:border-0">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-medium text-foreground">{name}</span>
        {week && <span data-sum className={`tabular-nums ${warn ? "text-warning" : "text-foreground"}`}>{sumWords(week)} used</span>}
      </div>
      {week && <PartsBar sum={week} warn={warn} label={`${name} accounts`} now={now} />}
      <div className="grid gap-0.5 text-xs text-muted-foreground tabular-nums">
        {out && <p data-out className="text-warning">{outWords(out, now)}</p>}
        {notes.map(note => <p key={note}>{note}</p>)}
      </div>
      {others.length > 0 && (
        <div data-others className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-2 pt-3">
          {others.map(sum => {
            const refills = whenWords(sum.resetsAt, now);
            return (
              <div key={sum.name} data-window={sum.name} className="col-span-full grid grid-cols-subgrid items-baseline gap-y-1 text-xs text-muted-foreground tabular-nums">
                <span className="truncate text-foreground">{sum.name}</span>
                <span className="text-end">{refills && `refills ${refills}`}</span>
                <span className="text-end">{sumWords(sum)}</span>
                <Progress className={`col-span-full ${STILL_BAR}`} value={filled(sum)} fill="muted" aria-label={`${sum.name} used`} />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
