import { useEffect, useRef, useState } from "react";
import { PROVIDER_OF } from "@server/shared/accounts";
import type { OfferedSignIn } from "@server/shared/contract-devices";
import { PROVIDER_NAME } from "@server/shared/usageMeter";
import { answerOffer, onDevicesPush, readOffered } from "../lib/devicesClient";
import { isWebMode } from "../lib/nativeWeb";
import { loadToast, useToastSync } from "./toastSync";

/**
 * The giver's notice of a sign-in one of his own computers offered
 * (docs/agents/pc-setup.md "A sign-in from one of his own computers"):
 * "Add Mac mini's sign-in to all computers?", the account, Add and
 * Decline; held until answered, and read again on a reload and on the box's
 * `device-offer`. Only the giver's desktop hears it (the methods are local).
 */
export function ComputerOfferToasts() {
  const [offers, setOffers] = useState<OfferedSignIn[]>([]);
  useEffect(() => {
    if (isWebMode()) return;
    const read = () => void readOffered().then(setOffers, () => {});
    const off = onDevicesPush({ offer: read });
    read();
    return off;
  }, []);
  return <OfferToasts offers={offers} onAnswered={(id) => setOffers((prev) => prev.filter((o) => o.id !== id))} />;
}

/** "Claude: him@example.com": the provider, then the address, else the account's id. */
export const offerWords = (offer: Pick<OfferedSignIn, "service" | "account" | "email">): string => {
  const provider = PROVIDER_OF[offer.service as keyof typeof PROVIDER_OF];
  return `${provider ? PROVIDER_NAME[provider] : offer.service}: ${offer.email ?? offer.account}`;
};

/** The refusal his press met, in one line. */
const failedWords = (offer: OfferedSignIn, reason: string): string =>
  reason === "on-file" ? `${offer.email ?? "That account"} is already on this Mac` : `The sign-in from ${offer.computer} was not added`;

export function OfferToasts({ offers, onAnswered }: { offers: OfferedSignIn[]; onAnswered: (id: string) => void }) {
  const answered = useRef(onAnswered);
  // Kept fresh after render, never during it (the React Compiler refuses a ref written in render).
  useEffect(() => {
    answered.current = onAnswered;
  });
  useToastSync(
    offers,
    (offer) => `computer-offer:${offer.id}`,
    (toast, offer, id) => {
      const answer = (add: boolean) => () => {
        answered.current(offer.id);
        void answerOffer(offer, add).then(
          (out) => {
            if (!out.ok && out.reason !== "gone") void loadToast().then((t) => t.error(failedWords(offer, out.reason)));
          },
          () => void loadToast().then((t) => t.error(failedWords(offer, "failed"))),
        );
      };
      // The question carries "to all computers", so the press stays one short word beside it.
      toast(`Add ${offer.computer}'s sign-in to all computers?`, {
        id,
        description: offerWords(offer),
        duration: Infinity,
        action: { label: "Add", onClick: answer(true) },
        cancel: { label: "Decline", onClick: answer(false) },
      });
    },
    (offer) => JSON.stringify([offer.computer, offer.service, offer.email, offer.account]),
  );
  return null;
}
