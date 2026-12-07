// A master's thread reports, folded to the action group's one line (transcriptRows.ts `reportFoldOf`).
import { createContext, useContext } from "react";
import { Bot, ChevronRight } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../components/ui/disclosure";
import { cn } from "../../lib/cn";
import { GROUP_LINE } from "./ActionGroup";
import { Counts } from "./Counts";

/** Opens or closes a fold by its key; the transcript remembers it and draws its rows again. */
export const ReportFoldContext = createContext<(key: string, open: boolean) => void>(() => {});

/** "14 reports from threads": what the fold's line says for the reports it stands for. */
export function reportFoldWords(reports: number): string {
  return `${reports} reports from threads`;
}

/**
 * The line a run of thread reports reads as in a master's chat, so the chat
 * reads as the person and the master: the action group's line (the agents'
 * glyph, the words, how many reports were failures, the chevron), opened and
 * closed by a hand alone and remembered as a group's is. Open, the rows it
 * stands for follow it as the transcript's own rows, each as it always drew.
 */
export function ReportFold({ foldKey, reports, failed, open }: { foldKey: string; reports: number; failed: number; open: boolean }) {
  const toggle = useContext(ReportFoldContext);
  return (
    <div data-report-fold className="flex min-w-0 items-center gap-2">
      <Button variant="ghost" data-group-line aria-expanded={open} onClick={() => toggle(foldKey, !open)} className={GROUP_LINE}>
        <span data-kind="agents" className="me-1 flex shrink-0">
          <Bot className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 truncate">{reportFoldWords(reports)}</span>
        <Counts failed={failed} />
        <ChevronRight aria-hidden className={cn("ms-1 size-3 shrink-0", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      </Button>
    </div>
  );
}
