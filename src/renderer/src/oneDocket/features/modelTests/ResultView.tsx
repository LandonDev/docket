import type { BlindResult } from "@shared/contract-modelTests";
import { CONSOLE } from "../../../components/ui/console";
import { StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { Counts } from "../../../surfaces/transcript/Counts";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";

/**
 * One letter's result, as the host captured it the same way for every model:
 * the check, the reply, the file, the change. Nothing here can name a model:
 * the host scrubbed the words before they left it.
 */
export function ResultView({ result, className }: { result: BlindResult; className?: string }) {
  const { reply, file, diff, check, diffStat, unfinished, cut } = result;
  const empty = !reply && !file && !diff && !check;
  return (
    <div className={cn("flex min-w-0 flex-col gap-5", className)}>
      {unfinished ? <StatusMark state="failed" word="Did not finish" detail={empty ? undefined : "What it left is below."} /> : null}
      {check ? <StatusMark state={check.exit === 0 ? "done" : "failed"} word={check.exit === 0 ? "Check passed" : "Check failed"} /> : null}
      {check && check.exit !== 0 && check.tail ? <pre className={cn(CONSOLE, "overflow-x-auto whitespace-pre")}>{check.tail}</pre> : null}
      {reply ? (
        <div className="text-[14px] leading-[22px]">
          <AgentMarkdown text={reply} />
        </div>
      ) : null}
      {file ? (
        <div className="text-[14px] leading-[22px]">
          <AgentMarkdown text={file} />
        </div>
      ) : null}
      {diff ? <DiffText diff={diff} stat={diffStat} /> : null}
      {empty && !unfinished ? <p className="m-0 text-muted-foreground">Nothing was captured.</p> : null}
      {cut ? <p className="m-0 text-xs text-muted-foreground">Cut at 512 KB.</p> : null}
    </div>
  );
}

/** The change against the starting commit: its files with their counts, then the lines. */
function DiffText({ diff, stat }: { diff: string; stat: BlindResult["diffStat"] }) {
  const files = filesOf(diff);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {stat ? (
        <div className="flex flex-col">
          {files.map(({ name, added, removed }) => (
            <div key={name} className="flex h-7 items-center gap-2 border-t border-border first:border-t-0">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <Counts added={added} removed={removed} className="text-xs" />
            </div>
          ))}
        </div>
      ) : null}
      <pre className={cn(CONSOLE, "overflow-x-auto whitespace-pre")}>
        {diff
          .split("\n")
          .filter((line) => !/^(diff --git |index |--- |\+\+\+ )/.test(line))
          .map((line, index) => (
          <span key={index} className={cn("block", line.startsWith("+") && !line.startsWith("+++") ? "text-success" : line.startsWith("-") && !line.startsWith("---") ? "text-destructive" : null)}>
            {line || " "}
          </span>
        ))}
      </pre>
    </div>
  );
}

/** Each file a unified diff touches, with its added and removed lines. */
export function filesOf(diff: string): { name: string; added: number; removed: number }[] {
  const files: { name: string; added: number; removed: number }[] = [];
  let at: (typeof files)[number] | null = null;
  for (const line of diff.split("\n")) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) {
      at = { name: head[2]!, added: 0, removed: 0 };
      files.push(at);
    } else if (at && line.startsWith("+") && !line.startsWith("+++")) at.added++;
    else if (at && line.startsWith("-") && !line.startsWith("---")) at.removed++;
  }
  return files;
}
