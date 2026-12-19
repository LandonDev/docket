// The one thing a thread waits on him for, said in the slot above its composer (docs/DESIGN.md "A thread's head").
import type { ReactNode } from "react";
import { Outbox } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { StatusMark, statusToneClass } from "../../components/ui/status";
import { TruncateTip } from "../../components/tip";
import { cn } from "../../lib/cn";

/** Whose wait it is: an agent of the thread asks him, a send failed, or sends wait for his press. */
export type NeedTone = "asks" | "failed" | "held";

/**
 * A need with its one press. With the slot empty it is the slot's whole row: the glyph on the `+` axis, the words,
 * and Open at the row's end. While a turn's row holds the slot (`turn`) it is one quiet button before the turn's own
 * actions, the words its label, so the need stays in reach and nothing moves; cut words keep a tip. An agent's ask
 * is amber and a failed send red, as their states are everywhere; sends that only wait for him are muted in both
 * forms, since the row already says Needs you, nothing here went wrong, and Stop stays the row's strongest word.
 */
export function NeedLine({
  tone,
  words,
  label,
  onOpen,
  turn = false,
  axis,
  clear,
}: {
  tone: NeedTone;
  words: string;
  /** The press, said whole for a screen reader: "Open 2 mails to send". */
  label: string;
  onOpen: () => void;
  turn?: boolean;
  /** The strip's class that puts a status glyph in the `+` button's box. */
  axis?: string;
  /** A layout's control that puts the need away (lib/threads/needLinePort.ts). It stands after the words of the
   *  slot's own row, the row's width from Open; the turn's quiet button has none, beside Stop. */
  clear?: ReactNode;
}) {
  const state = tone === "failed" ? "failed" : "waiting";
  if (turn)
    return (
      <Button data-need={tone} variant="ghost" size="xs" className={cn("min-w-0 shrink", tone === "held" ? "text-muted-foreground" : statusToneClass(state))} aria-label={label} onClick={onOpen}>
        {tone === "held" ? <Outbox className="shrink-0" /> : <StatusMark state={state} word={false} className="shrink-0" />}
        <TruncateTip text={words}>
          <span className="min-w-0 truncate">{words}</span>
        </TruncateTip>
      </Button>
    );
  return (
    <div data-need={tone} className="flex min-w-0 flex-1 items-center gap-1">
      {tone === "held" ? (
        <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
          <span className="grid w-7 shrink-0 place-items-center">
            <Outbox className="size-3.5" />
          </span>
          <span className="truncate">{words}</span>
        </span>
      ) : (
        <StatusMark state={state} word={words} className={axis} />
      )}
      {clear}
      <Button variant="secondary" size="xs" className="ml-auto shrink-0" aria-label={label} onClick={onOpen}>
        Open
      </Button>
    </div>
  );
}
