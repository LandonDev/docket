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
  const { reply, file, diff, check, unfinished, cut } = result;
  const empty = !reply && !file && !diff && !check;
  return (
    <div className={cn("flex min-w-0 flex-col gap-5", className)}>
      {unfinished ? <StatusMark state="failed" word="Did not finish" /> : null}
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
      {diff ? <DiffText diff={diff} /> : null}
      {empty && !unfinished ? <p className="m-0 text-muted-foreground">Nothing was captured.</p> : null}
      {cut ? <p className="m-0 text-xs text-muted-foreground">Cut at 512 KB.</p> : null}
    </div>
  );
}

/** The change against the starting commit: each file's name with its counts, then its lines. */
function DiffText({ diff }: { diff: string }) {
  const counts = new Map(filesOf(diff).map((f) => [f.name, f]));
  const files: { name: string | null; lines: string[] }[] = [];
  for (const line of diffLines(diff)) {
    if (line.file !== undefined) files.push({ name: line.file, lines: [] });
    else (files.at(-1) ?? files[files.push({ name: null, lines: [] }) - 1]!).lines.push(line.text);
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {files.map(({ name, lines }, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-1">
          {name ? (
            <div className="flex h-7 items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <Counts added={counts.get(name)?.added ?? 0} removed={counts.get(name)?.removed ?? 0} className="text-xs" />
            </div>
          ) : null}
          <pre className={cn(CONSOLE, "overflow-x-auto whitespace-pre")}>
            {lines.map((text, n) => (
              <span key={n} className={cn("block", text.startsWith("+") ? "text-success" : text.startsWith("-") ? "text-destructive" : null)}>
                {text || " "}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </div>
  );
}

/** A unified diff as it is drawn: a file's name in place of its four header lines, then its hunks. */
export function diffLines(diff: string): ({ file: string; text?: undefined } | { file?: undefined; text: string })[] {
  const out: ({ file: string; text?: undefined } | { file?: undefined; text: string })[] = [];
  for (const line of diff.split("\n")) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) out.push({ file: head[2]! });
    else if (!/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) )/.test(line)) out.push({ text: line });
  }
  return out;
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
