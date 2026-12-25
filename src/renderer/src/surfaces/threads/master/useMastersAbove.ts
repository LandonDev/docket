import { useEffect, useState, useSyncExternalStore } from "react";
import { sessionStore } from "../../../lib/tcserver/store";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { missingAbove } from "./standingEdit";

const subscribe = (listener: () => void): (() => void) => sessionStore.onMetaChange(listener);

/** True once every master above this one is here, so its rules read whole: an archived one is asked for by its id.
 *  One that no host could name holds nothing up. */
export function useMastersAbove(master: SessionMeta | null): boolean {
  const missing = useSyncExternalStore(subscribe, () => (master ? missingAbove(master, (id) => sessionStore.metaOf(id)) : null));
  const [asked, setAsked] = useState<string | null>(null);
  const host = master?.environmentId;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    const answered = () => {
      if (live) setAsked(missing);
    };
    void sessionStore.ensureMeta(missing, host).then(answered, answered);
    return () => {
      live = false;
    };
  }, [missing, host]);
  return !missing || asked === missing;
}
