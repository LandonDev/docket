import { useState } from "react";
import { Check, LockOpen } from "../../chrome/icons";
import { BusyLabel, Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { useLinkMay } from "../../lib/linkMay";
import { cn } from "../../lib/cn";
import { cardOfferLine, madeLine, offerLine } from "./model";
import { dismissOffer, removeGrant, takeOffer, type HostGrant, type HostOffer } from "./store";
import { pressFailWords } from "./failWords";

/**
 * A grant he has earned (docs/agents/work-outbox.md "Offered grants"), under
 * the sent item whose press completed the run, as a house rule's line sits
 * under a sent mail: past a hairline, one muted 13px line, the open lock, the
 * grant's name and why it is offered, Dismiss and Stop holding. Taken, the
 * line says so with Undo, which removes the grant; the offer does not come
 * back either way. A key that may not make grants on that host (the host's
 * admin rule) is never shown it.
 *
 * On a thread's request card (`card`) it is the card's own line: Stop holding
 * alone, since a card he leaves is answer enough, and no hairline where the
 * card has folded to its one line (`flush`). `onTaken` lets the card keep the
 * line once the host no longer lists the offer, so Undo stays in reach.
 */
export function OfferLine({ offer, card = false, flush = false, onTaken }: { offer: HostOffer; card?: boolean; flush?: boolean; onTaken?: () => void }) {
  const [busy, setBusy] = useState<"take" | "dismiss" | "undo" | null>(null);
  const [made, setMade] = useState<HostGrant | null>(null);
  const [gone, setGone] = useState(false);
  const may = useLinkMay(offer.environmentId, "work.outbox.takeOffer");
  const failed = (err: unknown) => void loadToast().then((t) => t.error(pressFailWords(err, "It did not go through")));
  const run = (which: "take" | "dismiss" | "undo", job: () => Promise<void>) => {
    setBusy(which);
    job()
      .catch(failed)
      .finally(() => setBusy(null));
  };
  if (gone || !may) return null;
  return (
    <div data-offer-line={offer.id} className={cn("flex flex-wrap items-start gap-x-2 gap-y-1 text-[13px] leading-5 text-muted-foreground", !flush && "border-t border-border pt-3")}>
        {made ? (
          <>
            <span className="flex h-5 w-3.5 shrink-0 items-center justify-center text-success">
              <Check className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">{madeLine(made.label)}</span>
            <Button variant="ghost" size="xs" className="-mt-0.5" disabled={busy !== null} onClick={() => run("undo", () => removeGrant(made).then(() => setGone(true)))}>
              <BusyLabel busy={busy === "undo"} label="Undo" />
            </Button>
          </>
        ) : (
          <>
            <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
              <LockOpen className="size-3.5" />
            </span>
            <span className={cn("min-w-0 flex-1", !card && "basis-60")}>{card ? cardOfferLine(offer) : offerLine(offer)}</span>
            <span className="-mt-0.5 ms-auto flex shrink-0 gap-2">
              {card ? null : (
                <Button variant="ghost" size="xs" disabled={busy !== null} onClick={() => run("dismiss", () => dismissOffer(offer).then(() => setGone(true)))}>
                  <BusyLabel busy={busy === "dismiss"} label="Dismiss" />
                </Button>
              )}
              <Button
                variant="secondary"
                size="xs"
                disabled={busy !== null}
                onClick={() =>
                  run("take", () =>
                    takeOffer(offer).then((g) => {
                      setMade(g);
                      onTaken?.();
                    }),
                  )
                }
              >
                <BusyLabel busy={busy === "take"} label="Stop holding" />
              </Button>
            </span>
          </>
        )}
    </div>
  );
}
