// Out of the React Compiler's hands: static drawings of a wait, the same every render, so a memo of them saves no
// work and its cache code is first-paint bytes for nothing (scripts/check-bundle-size.ts).
"use no memo";

/*
 * The chat cards' waits, light, so the transcript's fallbacks for the mail and Outbox chunks can draw them in the
 * first paint (scripts/entryGraph.test.ts keeps work/ out of it), and the cards' own reads draw the same: the bones
 * keep one shape and height from the chunk's wait to the read's.
 */
import { Bone, Bones } from "../../components/bones";
import { Button } from "../../components/ui/button";
import { Outbox } from "../../chrome/icons";
import { cn } from "../../lib/cn";
import { QUESTION_SHAPE } from "../cardShapes";

/** A mail card in the transcript: 12px radius, a hairline, no card inside it (work/mail/chat/cardParts.tsx). */
export const CARD = "tc-mail min-w-0 overflow-hidden rounded-xl border border-border bg-background";
/** A mail card's head: 36px, its title at 13px medium, its state at the end in 12px muted. */
export const HEAD = "flex h-9 items-center gap-2 px-3";

/** A mail card's shape while what it shows is on its way: its head's title over two lines of the mail, from sample words. */
export function MailCardBones() {
  return (
    <Bones label="Loading">
      <div className={CARD}>
        <div className={HEAD}>
          <p className="truncate text-[13px] leading-5 font-medium">Reply to Jordan Ellis</p>
        </div>
        <div className="flex flex-col gap-1 px-3 pt-1 pb-3 text-[13px] leading-5">
          <p className="truncate">Thanks, Saturday works. We will be there by five to set up.</p>
          <p className="truncate">I will bring the casters' desk and the spare cables.</p>
        </div>
      </div>
    </Bones>
  );
}

/** Two held mails, as the card's rows say them: the act, then what it is about. */
const SAMPLE_ROWS = [
  { act: "Send to Priya Shah", about: "Re: Travel for nationals" },
  { act: "Send to Coach Alvarez", about: "Roster for the spring split" },
];

/**
 * An `outbox_request` card while it is on its way, from sample words: its head, what he asked, two rows on the summary
 * list's own grid (SummaryList.tsx: 36px, the lead's place, the kind's glyph, the act and what it is about, the open
 * chevron) and its two presses. Light on purpose, so the transcript's fallback for the Outbox's chunk
 * (TranscriptBlock.tsx) and the card's own read (work/outbox/RequestCard.tsx) draw the one wait, and the bones never change shape.
 */
export function RequestCardBones() {
  return (
    <section className={cn("w-full border border-border bg-card", QUESTION_SHAPE)}>
      <div className="flex min-h-5 items-center gap-2">
        <Outbox className="size-3.5 shrink-0" />
        <h3 className="min-w-0 text-sm leading-5 font-medium">Send 2 mails to 2 people</h3>
      </div>
      <p className="mt-1 ps-[22px] text-[13px] leading-5">You asked: “send the travel mails to Priya and Coach”</p>
      <ul className="mt-3 flex flex-col">
        {SAMPLE_ROWS.map((row) => (
          <li key={row.act} data-summary-row={row.act} className="flex min-h-9 min-w-0 items-start gap-2 border-t border-border py-2 ps-0.5 text-[13px] leading-5 first:border-t-0">
            <span className="h-5 w-4 shrink-0" />
            <span className="grid h-5 w-4 shrink-0 place-items-center">
              <Bone className="size-3.5 rounded-sm" />
            </span>
            <span className="flex min-w-0 flex-1 items-baseline gap-x-2">
              <span className="min-w-0 truncate">{row.act}</span>
              <span className="min-w-0 flex-1 basis-0 truncate">{row.about}</span>
            </span>
            <span className="grid size-6 shrink-0 place-items-center -my-0.5">
              <Bone className="size-3.5 rounded-sm" />
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" disabled>
          Not now
        </Button>
        <Button size="sm" disabled skullet-block="">
          Send 2
        </Button>
      </div>
    </section>
  );
}
