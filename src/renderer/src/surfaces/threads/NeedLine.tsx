// The one thing a thread waits on him for, said in the slot above its composer (docs/DESIGN.md "A thread's head").
import type { MouseEvent, ReactNode } from "react";
import { Outbox } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { StatusMark, statusToneClass } from "../../components/ui/status";
import { TruncateTip } from "../../components/tip";
import { cn } from "../../lib/cn";

/** Whose wait it is: the thread or an agent of it asks him, a send failed, sends wait for his press, or the
 *  thread's own turn failed (`ended`). */
export type NeedTone = "asks" | "failed" | "held" | "ended";

/** Where a press came from: the control, and whether a key made it (a jump then lands without motion). */
export type NeedPress = (from: HTMLElement, keyboard: boolean) => void;

/**
 * A need with its one press. With the slot empty it is the slot's whole row: the glyph on the `+` axis, the words,
 * and the press at the row's end. While a turn's row holds the slot (`turn`) it is one quiet button before the turn's
 * own actions, the words its label, so the need stays in reach and nothing moves; cut words keep a tip. An agent's ask
 * is amber and a failed send red, as their states are everywhere; sends that only wait for him are muted in both
 * forms, since the row already says Needs you, nothing here went wrong, and Stop stays the row's strongest word.
 *
 * `named` is the layout whose rows say Needs you and may clear it (lib/threads/needLinePort.ts): the line then says
 * the state as the thread's row does ("Needs you 2 mails to send", "Failed <the reason>"), amber or red, and its
 * `clear` stands before the press at the row's end, never on a hover alone.
 */
export function NeedLine({
  tone,
  words,
  label,
  onOpen,
  press = "Open",
  turn = false,
  named = false,
  axis,
  clear,
}: {
  tone: NeedTone;
  words: string;
  /** The press, said whole for a screen reader: "Open 2 mails to send". */
  label: string;
  /** Absent, the line is the need and its `clear` alone: a failure in a thread with no card to show. Never with `turn`. */
  onOpen?: NeedPress;
  /** The press's word: Open for a sheet or another thread, Show for a card further up this one. */
  press?: string;
  turn?: boolean;
  named?: boolean;
  /** The strip's class that puts a status glyph in the `+` button's box. */
  axis?: string;
  /** A layout's control that puts the need away (lib/threads/needLinePort.ts), before the press. */
  clear?: ReactNode;
}) {
  const state = tone === "failed" || tone === "ended" ? "failed" : "waiting";
  const quiet = tone === "held" && !named;
  const open = (event: MouseEvent<HTMLElement>) => onOpen?.(event.currentTarget, event.detail === 0);
  if (turn)
    return (
      <>
        <Button data-need={tone} variant="ghost" size="xs" className={cn("min-w-0 shrink", quiet ? "text-muted-foreground" : statusToneClass(state))} aria-label={label} onClick={open}>
          {quiet ? <Outbox className="shrink-0" /> : <StatusMark state={state} word={false} className="shrink-0" />}
          <TruncateTip text={words}>
            <span className="min-w-0 truncate">{words}</span>
          </TruncateTip>
        </Button>
        {clear}
      </>
    );
  return (
    <div data-need={tone} className="flex min-w-0 flex-1 items-center gap-1">
      {quiet ? (
        <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
          <span className="grid w-7 shrink-0 place-items-center">
            <Outbox className="size-3.5" />
          </span>
          <span className="truncate">{words}</span>
        </span>
      ) : named && tone !== "failed" ? (
        <StatusMark state={state} detail={words || undefined} className={axis} />
      ) : (
        <StatusMark state={state} word={words} className={axis} />
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {clear}
        {onOpen ? (
          <Button variant="secondary" size="xs" aria-label={label} onClick={open}>
            {press}
          </Button>
        ) : null}
      </span>
    </div>
  );
}
