import { useSyncExternalStore } from "react";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { Button } from "../../../components/ui/button";
import { Progress } from "../../../components/ui/progress";
import { Tip } from "../../../components/tip";
import { sameItems, useSessionMetasDerived } from "../../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { accountsStore } from "../../../stores/accounts";
import { foldLines, lineSaid, lineWords, runningKeys, runningLines, shortNames, type RunningLine } from "./usageLines";

const keysOf = (metas: SessionMeta[]): string[] => runningKeys(metas);

/** The models threads run now, on every computer: it moves on a meta push that changes who is at work and on the accounts push, and asks nothing. Any strip that draws usage reads this, never a selector of its own. */
export function useRunningLines(now: number): RunningLine[] {
  const keys = useSessionMetasDerived(keysOf, sameItems);
  const snapshots = useSyncExternalStore(accountsStore.subscribe, accountsStore.all, accountsStore.all);
  return runningLines(keys, snapshots, now);
}

/** The columns every list of lines shares: mark, name, bar, words. The name and the words take what they need and the bar the rest, down to nothing in a narrow column. */
export const LINE_COLUMNS = "grid grid-cols-[1rem_minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5";

/**
 * One model at work: its provider's mark, its short name, the bar of the
 * window that stops it first, then the share left or when room comes back.
 * A row of the parent's `LINE_COLUMNS`, so every bar and number starts on one
 * edge. It names no account: those are the tip's and the label's.
 */
export function ModelLine({ line, now, short }: { line: RunningLine; now: number; /** The word a nameless line keeps (`shortNames`). */ short?: string | null }) {
  const { words, warn } = lineWords(line, now);
  return (
    <span data-line={line.model} className="col-span-full grid grid-cols-subgrid items-center">
      <HarnessIcon harness={line.provider} className="size-4 text-muted-foreground" />
      <span data-slot="line-name" className="truncate text-[13px] text-foreground">
        {short ? (
          <>
            <span className="one-name-full">{line.model}</span>
            <span className="one-name-short">{short}</span>
          </>
        ) : (
          line.model
        )}
      </span>
      {/* The track is a wash of foreground, not the muted fill: it holds on the button's hovered and open ground, which muted matches in dark. */}
      <Progress aria-hidden className="[&_[data-slot=progress-track]]:bg-(--track)" value={Math.round(line.share * 100)} fill={warn ? "warning" : "muted"} />
      <span data-slot="line-words" className={warn ? "text-end text-xs whitespace-nowrap text-warning tabular-nums" : "text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums"}>{words}</span>
    </span>
  );
}

/** One model's columns on the status line: mark, name, a short bar, words. Each line keeps its own grid, so lines
 *  stand side by side and every part keeps its place inside one. */
export const INLINE_COLUMNS = "grid grid-cols-[1rem_auto_2.5rem_auto] items-center gap-x-1.5";

/**
 * Usage on the status line, without a press: a line per model at work, tightest first, side by side. One button,
 * so a press opens the full Usage view, where any folded line is listed first.
 */
export function RunningUsage({ lines, now, ...trigger }: { lines: readonly RunningLine[]; now: number } & React.ComponentProps<"button">) {
  const { shown, folded } = foldLines(lines);
  const said = lines.map(line => lineSaid(line, now));
  // Where the line drops names, a mark two shown lines share keeps a word.
  const shorts = shortNames(shown);
  return (
    <Tip side="top" label={<span className="grid gap-0.5 text-start">{said.map(text => <span key={text}>{text}</span>)}</span>}>
      <Button
        variant="ghost"
        size="xs"
        data-running-usage
        aria-label={`Usage: ${said.join(". ")}`}
        className="one-usage min-w-0 shrink gap-3 px-2 font-normal hover:bg-chrome-hover-ghost aria-expanded:bg-chrome-hover-ghost"
        {...trigger}
      >
        {shown.map((line, at) => (
          <span key={`${line.provider}:${line.model}`} data-shared={shorts[at] ? "" : undefined} className={`one-usage-line ${INLINE_COLUMNS}`}>
            <ModelLine line={line} now={now} short={shorts[at]} />
          </span>
        ))}
        {folded.length > 0 && <span data-more className="text-muted-foreground tabular-nums">+{folded.length}</span>}
      </Button>
    </Tip>
  );
}
