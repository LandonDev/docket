import { useSyncExternalStore } from "react";
import { PROVIDER_NAME } from "@server/shared/usageMeter";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { Button } from "../../../components/ui/button";
import { Progress } from "../../../components/ui/progress";
import { sameItems, useSessionMetasDerived } from "../../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { accountsStore } from "../../../stores/accounts";
import { foldLines, lineWords, runningKeys, runningLines, type RunningLine } from "./usageLines";

const keysOf = (metas: SessionMeta[]): string[] => runningKeys(metas);

/** The accounts threads spend from now, on every computer: it moves on a meta push that changes who is at work and on the accounts push, and asks nothing. */
export function useRunningLines(now: number): RunningLine[] {
  const keys = useSessionMetasDerived(keysOf, sameItems);
  const snapshots = useSyncExternalStore(accountsStore.subscribe, accountsStore.all, accountsStore.all);
  return runningLines(keys, snapshots, now);
}

const said = (line: RunningLine, words: string): string => [`${PROVIDER_NAME[line.provider]} account ${line.account}`, words].filter(Boolean).join(", ");

/**
 * The foot's usage, without a press: a line per account at work (its harness,
 * its name, the bar of its tightest window, then the share left or when room
 * comes back), tightest first. One button, so a press opens the full Usage
 * view; the columns are shared down the lines, so every bar and every number
 * starts on one edge. Its width is the column's, never its names': the side
 * column sizes to its content, and a long account name would widen it.
 */
export function RunningUsage({ lines, now, ...trigger }: { lines: readonly RunningLine[]; now: number } & React.ComponentProps<"button">) {
  const { shown, more } = foldLines(lines);
  return (
    <Button
      variant="ghost"
      data-running-usage
      aria-label={`Usage: ${shown.map(line => said(line, lineWords(line, now).words)).join("; ")}${more ? `; ${more} more` : ""}`}
      className="grid h-auto w-full content-center [contain:inline-size] grid-cols-[1rem_minmax(0,1fr)_3.5rem_auto] items-center justify-start gap-x-2 gap-y-1.5 rounded-md px-3 py-1.5 text-start font-normal hover:bg-chrome-hover-ghost aria-expanded:bg-chrome-hover-ghost"
      {...trigger}
    >
      {shown.map(line => {
        const { words, warn } = lineWords(line, now);
        return (
          <span key={`${line.provider}:${line.account}`} data-line={line.account} className="col-span-full grid grid-cols-subgrid items-center">
            <HarnessIcon harness={line.provider} className="size-4 text-muted-foreground" />
            <span className="truncate text-[13px] text-foreground">{line.account}</span>
            <Progress aria-hidden value={line.share === null ? null : Math.round(line.share * 100)} fill={warn ? "warning" : "muted"} />
            <span className={warn ? "text-end text-xs whitespace-nowrap text-warning tabular-nums" : "text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums"}>{words}</span>
          </span>
        );
      })}
      {more > 0 && <span data-more className="col-start-2 text-xs text-muted-foreground tabular-nums">+{more}</span>}
    </Button>
  );
}
