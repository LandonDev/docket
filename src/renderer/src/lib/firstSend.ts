import { flushSync } from "react-dom";
import { restoreRefusedDraft } from "./composerDrafts";
import { chipPort } from "./contextChips";
import { projectDrafts } from "./projectDrafts";
import type { Attachment, Session } from "./session";
import { sessionStore } from "./tcserver/store";

/** The field clears at Enter. The host accepts the draft at create, long before the turn ends. */
export function holdFirstSend(session: Session, key: string | null, text: string, attachments: Attachment[]) {
  const { id } = session;
  const words = chipPort.get()?.submittedText?.(id) ?? text;
  if (key) projectDrafts.holdSend(key, words, attachments);

  let settled = false;
  const finish = (reason?: string) => {
    if (settled) return false;
    settled = true;
    stop();
    const created = !!sessionStore.metaOf(id);
    if (!created && reason) {
      // Removing the optimistic turn can remount the field in EmptySession.
      // Keep its cleanup separate from the held draft until that mount finishes.
      flushSync(() => sessionStore.patch(id, {
        blocks: session.blocks, busy: false, title: session.title, sentAt: session.sentAt, thread: session.thread,
      }));
    }
    const saved = projectDrafts.settleSend(id, created);
    chipPort.get()?.settleSend?.(id, created);
    if (created || !reason) return false;
    restoreRefusedDraft(id, saved ?? { segments: [{ text: words }], attachments }, reason);
    return true;
  };
  const stop = sessionStore.onMetaChange(() => {
    if (sessionStore.metaOf(id)) finish();
  });
  return finish;
}
