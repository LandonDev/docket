import { useSyncExternalStore } from "react";
import { opening, type ComposeState, type MailBox } from "work-kit/mail";
import type { MailInView } from "./chat/subject";
import { keepPlace, keptPlace } from "../shell/place";

/**
 * What each workspace's Mail shows (docs/agents/work-mail.md): its mailbox, the open mail, a mail being written and
 * the chat beside it, kept while the window lives so coming back finds it as it was. Its own module, so the chat's
 * cards in any transcript can put a draft in the reply box without loading the Mail view.
 */

export interface MailPage {
  account: string | null;
  /** The mailbox the list shows. */
  box: MailBox;
  threadId: string | null;
  sheetOpen: boolean;
  compose: ComposeState | null;
  /** The chat beside the mail is open. */
  chat: boolean;
  /** What the chat stays about while a mail opened from inside it is shown; null follows his moves. */
  chatAt: MailInView | null;
}

export const BLANK: MailPage = { account: null, box: "inbox", threadId: null, sheetOpen: false, compose: null, chat: false, chatAt: null };

// What each workspace's Mail showed (its mailbox, the open mail, a mail being written), kept while the window lives, so coming back finds it as it was.
export const pages = new Map<string, MailPage>();
const listeners = new Set<() => void>();

/** The open mail as the record gave it, by workspace, until the page moves off it: Mail checks it still exists. */
const keptMail = new Map<string, string>();
export const keptMailOf = (workspaceId: string): string | null => keptMail.get(workspaceId) ?? null;

const BOXES: readonly MailBox[] = ["inbox", "needsMe", "waiting", "unread", "drafts", "scheduled", "sent", "snoozed", "archive", "trash"];
/** What of a page outlives the window (lib/workReturn.ts): the account, the mailbox, the open mail and the chat beside it. A mail being written is LifeOS's own saved draft. */
type Kept = Pick<MailPage, "account" | "box" | "threadId" | "chat">;

/** A workspace's page, first read from the record a window before this one left. */
function pageAt(workspaceId: string): MailPage {
  let page = pages.get(workspaceId);
  if (!page) {
    const kept = keptPlace<Kept>(workspaceId, "mail", { account: "string", box: "string", threadId: "string", chat: "boolean" });
    page = { ...BLANK, ...kept, box: kept.box && BOXES.includes(kept.box) ? kept.box : BLANK.box };
    pages.set(workspaceId, page);
    if (page.threadId) keptMail.set(workspaceId, page.threadId);
  }
  return page;
}

/** Changes what a workspace's Mail shows. Exported for the preview page, which sets a scene. */
export function patch(workspaceId: string, next: Partial<MailPage>): void {
  const page = { ...pageAt(workspaceId), ...next };
  pages.set(workspaceId, page);
  if (page.threadId !== keptMail.get(workspaceId)) keptMail.delete(workspaceId);
  keepPlace(workspaceId, "mail", { account: page.account, box: page.box, threadId: page.threadId, chat: page.chat });
  for (const listener of listeners) listener();
}

export function usePage(workspaceId: string): MailPage {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => pageAt(workspaceId),
  );
}

/** What a workspace's Mail shows now. */
export const pageOf = (workspaceId: string): MailPage => pageAt(workspaceId);

/** What each workspace's Mail shows now, so a mail opened from a chip can keep the chat on what it was about. */
export const liveViews = new Map<string, MailInView>();

/**
 * Opens a mail by the view's own way in (a sent chip, a chip in the chat): an open chat does not move with it, it
 * stays on what it was about until his own next move in the list.
 */
export function showMail(workspaceId: string, threadId: string): void {
  const now = pageAt(workspaceId);
  if (now.chat && !now.chatAt) patch(workspaceId, { chatAt: liveViews.get(workspaceId) ?? null });
  patch(workspaceId, { threadId, compose: null });
}

/** The row id of his own reply open in each workspace's Mail once the composer saved it (work-kit's `onView`), else null. */
export const liveDraftIds = new Map<string, string | null>();

/**
 * Puts a draft in Mail's reply box (the chat's Put in reply): in the thread it answers, opened there if it is not, or
 * as a new mail. His own reply that was open stays saved in Drafts; the answer is what Undo puts back (that mail, and
 * his reply opened again on its saved row), or null when no words of his were open.
 */
export function putInReply(workspaceId: string, draft: { id: string; threadId?: string | null; full?: boolean }): Pick<MailPage, "threadId" | "compose"> | null {
  const { threadId, compose } = pageOf(workspaceId);
  const open = compose?.open as { kind?: string; id?: string } | undefined;
  // His reply as a saved row: the row it was opened on, else the row his composer saved it to.
  const his = open?.kind === "row" ? (open.id ?? null) : (liveDraftIds.get(workspaceId) ?? null);
  const back = compose && his && his !== draft.id ? { threadId, compose: opening(compose.threadId ? { open: { kind: "row", id: his }, threadId: compose.threadId, full: compose.full } : { open: { kind: "row", id: his }, full: true }) } : null;
  if (draft.threadId && threadId !== draft.threadId) showMail(workspaceId, draft.threadId);
  patch(workspaceId, {
    // The draft's own row, so the composer shows its own To, Cc and Bcc; `full` puts every field row in view.
    compose: opening(draft.threadId ? { open: { kind: "row", id: draft.id }, threadId: draft.threadId, full: !!draft.full } : { open: { kind: "row", id: draft.id }, full: true }),
  });
  return back;
}

/**
 * Opens a draft under its job's Mail → Drafts (a draft item's Show in Mail): a reply in the thread it answers, in
 * the composer as it sits there; a new mail fills the pane.
 */
export function showDraft(workspaceId: string, draft: { id: string; threadId: string | null }): void {
  patch(workspaceId, {
    box: "drafts",
    threadId: draft.threadId,
    chatAt: null,
    compose: opening(draft.threadId ? { open: { kind: "row", id: draft.id }, threadId: draft.threadId, full: false } : { open: { kind: "row", id: draft.id }, full: true }),
  });
}
