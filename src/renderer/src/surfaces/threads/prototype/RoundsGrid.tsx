import { useState } from "react";
import { letterOf, pickOf, roundsOf, type Look, type ThreadLooks } from "@shared/looks";
import { ChevronRight } from "../../../chrome/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { cn } from "../../../lib/cn";
import { NotesPress, type NotesTarget } from "./LookNotes";
import { LookCaption, LookFrame, type LookActions } from "./LookParts";
import { LookStrip } from "./LookStrip";
import { roundFacts } from "./stageModel";

/**
 * A thread's looks as tiles, round by round (docs/LAYOUT.md "Prototype"):
 * the newest round leads and stands open; each round before it is kept
 * under its own line ("Round 1", its count and what he picked from it),
 * shut until he opens it, its looks still seen as small pictures. One round
 * needs no name. The thread's board and the Prototypes place both draw
 * this, so a look reads and acts the same in either.
 */

/** How many of a shut round's looks stand as small pictures. */
const SHUT_ROUND_MAX = 12;

export function RoundsGrid({
  doc,
  looks,
  actions,
  target,
  onOpenLook,
  className,
}: {
  doc: ThreadLooks | undefined;
  looks: readonly Look[];
  actions: LookActions;
  target: NotesTarget;
  /** A press on a look's picture. */
  onOpenLook: (look: Look) => void;
  className?: string;
}) {
  // The rounds he opened or shut himself; until he says, the newest is open and the ones before it shut.
  const [folds, setFolds] = useState<Record<number, boolean>>({});
  const rounds = roundsOf(looks);
  return (
    <div className={cn("flex flex-col gap-6", className)}>
      {rounds.map(({ round, looks: shown }, index) => {
        const grid = (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-x-4 gap-y-6">
            {shown.map((look) => {
              const picked = !!pickOf(actions, look.id);
              return (
                <li key={look.id} data-look={look.id} data-picked={picked || undefined} className="flex min-w-0 flex-col gap-2">
                  <LookFrame look={look} environmentId={actions.environmentId} picked={picked} onOpen={() => onOpenLook(look)} className="aspect-[16/10] w-full" />
                  <LookCaption look={look} letter={letterOf(looks, look.id)} actions={actions} notes={<NotesPress doc={doc} look={look} target={target} />} />
                </li>
              );
            })}
          </ul>
        );
        if (rounds.length === 1) {
          return (
            <section key={round} aria-label={`Round ${round}`}>
              {grid}
            </section>
          );
        }
        const open = folds[round] ?? index === 0;
        return (
          <section key={round} aria-label={`Round ${round}`}>
            <Collapsible open={open} onOpenChange={(next) => setFolds((had) => ({ ...had, [round]: next }))}>
              <div className="flex min-h-6 items-center gap-2">
                <CollapsibleTrigger className="group/d inline-flex min-h-6 items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground">
                  Round {round}
                  <ChevronRight className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
                </CollapsibleTrigger>
                {doc ? <span className="text-xs text-muted-foreground">{roundFacts(doc, round, index === 0)}</span> : null}
              </div>
              {/* The fold itself clips what it holds: 4px of room on each side of it keeps a picked look's edge whole. */}
              <CollapsibleContent className="-mx-1 -mb-1 px-1 pb-1">
                <div className="pt-2">{grid}</div>
              </CollapsibleContent>
            </Collapsible>
            {/* Shut, a round is still seen: its looks as small pictures, which take no press. */}
            {open ? null : (
              <LookStrip
                environmentId={actions.environmentId}
                className="pt-2"
                looks={{ count: shown.length, round, showing: false, thumbs: shown.slice(0, SHUT_ROUND_MAX).map((look) => ({ id: look.id, title: look.title, ...(look.thumb ? { thumb: look.thumb } : {}) })) }}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
