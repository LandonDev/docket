// A message sent on from another thread, inside his bubble (rides talkChunk; docs/agents/send-to-thread.md).
import { useContext, type RefObject } from "react";
import type { Forwarded } from "@shared/forward";
import { Forward } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { useSessionMeta, useWanted } from "../../lib/tcserver/store";
import { SelectSessionContext } from "../AgentMarkdown";
import { MENTION_CHIP } from "./UserMessage";

/**
 * The message he sent on, inside his bubble and over his own line: one 12px
 * muted line saying where it came from ("From" or "Reported from", then the
 * thread, a chip that opens it where the message carries its reference and
 * this window knows the thread, else its name), and the message as a
 * blockquote (the 2px `border` line, muted, upright), four lines until Show
 * more opens the bubble.
 */
export function ForwardedQuote({ forwarded, quoteRef, expanded, spaced }: { forwarded: Forwarded; quoteRef: RefObject<HTMLQuoteElement | null>; expanded: boolean; spaced: boolean }) {
  const onSelectSession = useContext(SelectSessionContext);
  const ref = forwarded.from.ref;
  // A thread on another computer is named `<host>:<id>`; the window knows it by its id.
  const id = ref ? ref.threadId.slice(ref.threadId.lastIndexOf(":") + 1) : null;
  useWanted([id]);
  const known = useSessionMeta(id);
  return (
    <div data-forwarded={forwarded.report ? "report" : "send"} className={spaced ? "mb-2" : undefined}>
      <div className="flex min-w-0 items-center gap-1 text-xs leading-4 text-muted-foreground">
        <Forward className="size-3 shrink-0" />
        <span className="shrink-0">{forwarded.report ? "Reported from" : "From"}</span>
        {known && onSelectSession ? (
          <Button variant="ghost" size="xs" className={cn(MENTION_CHIP, "min-w-0 text-foreground")} onClick={() => onSelectSession(known.id)}>
            <span className="truncate">{known.title}</span>
          </Button>
        ) : (
          <span className="min-w-0 truncate text-foreground">{forwarded.from.title}</span>
        )}
      </div>
      <blockquote ref={quoteRef} className={cn("mt-1 border-l-2 border-border pl-3 break-words whitespace-pre-wrap text-muted-foreground", expanded ? "" : "line-clamp-4")}>
        {forwarded.quote}
      </blockquote>
    </div>
  );
}
