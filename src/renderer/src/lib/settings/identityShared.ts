import { useEffect, useState } from "react";
import { identitySharedFrom } from "@server/shared/hardware";
import { probeDoctor } from "../tcserver/catalog";

/**
 * Whether a computer says another machine registers under its environment id (its `doctor.get`'s `identity.shared`,
 * told to it by the host it registers with: docs/agents/several-computers.md "The hardware stamp"). Asked of the
 * computer the page is about, through the doctor read its page already shares; false until it answers, on a Docket
 * from before the stamp, and while `ask` is off (a computer out of reach).
 */
export function useIdentityShared(environmentId: string, ask = true): boolean {
  const [answer, setAnswer] = useState({ environmentId, shared: false });
  useEffect(() => {
    if (!ask) return;
    let live = true;
    probeDoctor(environmentId).then(
      (doctor) => {
        const identity = (doctor as { identity?: { shared?: unknown } }).identity;
        if (live) setAnswer({ environmentId, shared: identitySharedFrom(identity?.shared) !== null });
      },
      () => {
        // A read that failed claims nothing; the page's own sections say the computer did not answer.
      },
    );
    return () => {
      live = false;
    };
  }, [environmentId, ask]);
  return ask && answer.environmentId === environmentId && answer.shared;
}
