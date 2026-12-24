import { useEffect, useSyncExternalStore } from "react";
import { dialogsChunk } from "../surfaces/chunks";
import { folderLook, onFolderLook } from "../lib/links/folderLook";
import { cancelConfirms, headConfirm, subscribeConfirms } from "./confirmQueue";

/** The dialog could not load: every waiting confirm is answered as its Cancel (no irreversible step is taken), and
 *  the next request loads it afresh. */
function Unloaded({ retry }: { retry: () => void }) {
  useEffect(() => {
    cancelConfirms();
    retry();
  }, [retry]);
  return null;
}

const ConfirmHost = dialogsChunk.surface("ConfirmHost", null, (retry) => <Unloaded retry={retry} />);

const waiting = (): boolean => headConfirm() !== undefined;

/** Mounted once beside the app (main.tsx). The confirm's dialog rides the dialogs chunk and mounts once a request
 *  waits, so the first paint carries the asking alone (chrome/confirmQueue.ts). */
export function ConfirmGate() {
  return useSyncExternalStore(subscribeConfirms, waiting) ? <ConfirmHost /> : null;
}

const FolderLookHost = dialogsChunk.surface("FolderLookHost");
const looking = (): boolean => folderLook() !== null;

/** Beside it, for a link's folder looked at on another computer (chrome/FolderLook.tsx). */
export function FolderLookGate() {
  return useSyncExternalStore(onFolderLook, looking) ? <FolderLookHost /> : null;
}
