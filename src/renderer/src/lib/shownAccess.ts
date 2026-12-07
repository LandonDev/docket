import { useSyncExternalStore } from "react";
import { newThreadAccess, type RuntimeMode, type Session } from "./session";
import { sessionStore } from "./tcserver/store";
import { workspaceStore } from "./tcserver/workspaces";

/**
 * The access a composer shows: an unsent draft he did not pick shows his defaults as they load and as they change
 * (lib/session.ts `newThreadAccess`), else the thread's own. Read in the store's snapshot, never in the hook's body:
 * the built renderer's React Compiler caches a body's call on the hook's argument, so a draft kept the access it first
 * showed after his defaults followed the box (shownAccess.dom.test.ts drives the compiled copy).
 */
export function useShownAccess(session: Session): RuntimeMode {
  return useSyncExternalStore(workspaceStore.subscribe, () => {
    const unpicked = !session.accessPicked && sessionStore.isDraft(session.id) && !sessionStore.isProvisional(session.id);
    return unpicked ? newThreadAccess(session.environmentId, session) : session.runtimeMode;
  });
}
