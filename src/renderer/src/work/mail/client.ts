import { createContext, createElement, useContext, useLayoutEffect, useMemo, useRef, type ComponentProps } from "react";
import { useConvex } from "convex/react";
import { Mailbox, type ComposeMessage, type MailClient, type MailWrite, type OutboxActions, type ThreadSummary } from "work-kit/mail";
import { createLifeosMailClient } from "work-kit/lifeos";
import type { MailSeen, MailSendAnswer } from "@shared/contract-work-mail";
import { loadToast } from "../../components/ui/toaster";
import { mayMarkRevealRead, onRevealReadChange } from "../../lib/revealRead";
import { registry } from "../../lib/connection";
import { workErrorWords } from "../../lib/workErrorWords";
import { workOpenPort } from "../../lib/workSwitch";
import { useInvitations } from "./invitations";
import { saveOriginal } from "./original";
import { mailPeopleFor } from "./people";
import { lastSentFrom, newMailFrom, rememberSentFrom } from "./newMailFrom";
import { claimAnswer } from "./writeAnswer";

/**
 * TempCode's `MailClient` (work-kit/mail README, "The two seams"): LifeOS's
 * own, with Send taken through the host. One per host and LifeOS address,
 * kept for the window's life, since the screens call its hooks in a fixed
 * order. The look and manners are `kit.tsx`, which reaches no host.
 */

/** Mail that went through the hold: the hold has it as sent, so Undo cannot pull it back into a draft behind the hold's back. */
const heldSends = new Set<string>();

/**
 * The composer's Send: the draft is saved as he sees it, then the host sends it (`work.mail.send`)
 * only if LifeOS's row still says what he saw (people, subject, words, HTML, files and sender); this window never sends. Undo on a mail the hold
 * sent answers false, which the composer reads as "Already sent".
 *
 * A held draft's send comes here twice over: the composer saved it at the press, waited out the undo time, and now asks with `waited`.
 * That second call saves nothing: what he pressed on is only compared, so an edit made while it waited (by him in another window, by
 * the thread's agent) is never written over, and the host refuses the send because the row no longer says what he saw.
 */
/** Everything of a mail that goes, as he saw it, so the host refuses a row changed in any of it: the HTML and the files too. */
function seenOf(m: ComposeMessage): MailSeen {
  const attachments = [...(m.attachments ?? []).map((f) => ({ id: f.storageId, name: f.name })), ...(m.forwardParts ?? []).map((f) => ({ id: `part:${f.partId}`, name: f.name }))];
  return { to: m.to.map((a) => a.address), cc: m.cc.map((a) => a.address), bcc: m.bcc.map((a) => a.address), subject: m.subject, text: m.text, html: m.html ?? "", attachments, accountId: m.accountId, ...(m.from ? { from: { ...(m.from.name ? { name: m.from.name } : {}), address: m.from.address } } : {}) };
}

/** `sentFrom`: told the account each mail he sends leaves from, once the host has it. */
export function sendThroughHost(env: string, actions: OutboxActions, sentFrom?: (accountId: string) => void): OutboxActions {
  return {
    ...actions,
    send: async (args) => {
      const id = args.waited && args.id ? args.id : await actions.save(args);
      // A time he picked goes with its zone and the reply tick; his press with a time is his own send for that instant.
      const time = args.sendAt !== undefined ? { sendAt: args.sendAt, ...(args.sendZone ? { sendZone: args.sendZone } : {}), ...(args.cancelIfReply !== undefined ? { cancelIfReply: args.cancelIfReply } : {}) } : {};
      const answer = await registry.linkOf(env).request<MailSendAnswer>("work.mail.send", { id, seen: seenOf(args.message), ...time, ...(args.waited ? { waited: true } : {}) });
      if (answer.via === "hold") heldSends.add(id);
      sentFrom?.(args.message.accountId);
      return id;
    },
    cancel: (id) => (heldSends.has(id) ? Promise.resolve(false) : actions.cancel(id)),
    // Moving a scheduled mail and sending it now are presses too: the host carries them out, never this window.
    reschedule: async (id, time) => {
      await registry.linkOf(env).request("work.mail.reschedule", { id, sendAt: time.sendAt, ...(time.sendZone ? { sendZone: time.sendZone } : {}), ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {}) });
    },
    sendNow: async (id) => (await registry.linkOf(env).request<{ sendAt: number }>("work.mail.sendNow", { id })).sendAt,
    // A failed mail one of this host's threads made is sent again by the hold, on what the thread's foot showed him;
    // any other is his own and LifeOS queues it again.
    retry: async (id, row) => {
      if (row?.origin?.app !== "tempcode") return actions.retry(id, row);
      await registry.linkOf(env).request<MailSendAnswer>("work.mail.send", { id, seen: seenOf(row.message) });
      heldSends.add(id);
    },
  };
}

/**
 * Waiting on's Draft a nudge: the host starts a Work thread that drafts the follow-up (held, as every draft),
 * and the thread opens. While the host starts it, a toast says so with a spinner; a refusal says why.
 */
export async function startNudge(env: string, workspaceId: string, threadId: string): Promise<void> {
  const toast = await loadToast();
  const id = toast.loading("Starting a thread to draft the nudge");
  try {
    const { sessionId } = await registry.linkOf(env).request<{ sessionId: string }>("work.mail.nudge", { workspaceId, threadId });
    toast.dismiss(id);
    workOpenPort.get()?.(sessionId);
  } catch (err) {
    toast.error("The nudge did not start", { id, description: workErrorWords(err) || undefined });
  }
}

/** How long the `z` key may still take back the last act: as long as its toast offers Undo. */
const UNDO_FOR_MS = 8000;
let last: { undo: () => void; until: number } | null = null;

/** Takes back the last act whose toast offered Undo, as that toast's own Undo would; once, and only while the toast could. */
export function undoLast(): void {
  const act = last;
  last = null;
  if (act && Date.now() <= act.until) act.undo();
}

/**
 * Every write a screen makes: its toast on success, with Undo where it has one, and on failure one toast that names
 * the act ("Did not archive") with the reason under it when it is plain. A screen that waits on the write's answer
 * (`answerOf`, writeAnswer.ts) is told it, and told again when its Undo went through; a refusal is then that screen's
 * to say, so no toast says it twice.
 */
export const write: MailWrite = async ({ run, failed, message, undo }) => {
  const tell = claimAnswer();
  try {
    const result = await run();
    let undone: (() => void) | null = null;
    tell?.({ ok: true, ...(undo ? { undone: new Promise<void>((resolve) => (undone = resolve)) } : {}) });
    if (message) {
      void loadToast().then((toast) => {
        if (!undo) return void toast(message);
        let done = false;
        const back = (): void => {
          if (done) return;
          done = true;
          void undo(result).then(
            () => undone?.(),
            () => toast.error("Undo did not go through"),
          );
        };
        last = { undo: back, until: Date.now() + UNDO_FOR_MS };
        toast(message, { duration: UNDO_FOR_MS, action: { label: "Undo", onClick: back } });
      });
    }
    return result;
  } catch (error) {
    tell?.({ ok: false, error });
    if (!tell) void loadToast().then((toast) => toast.error(failedLine(failed), { description: workErrorWords(error, { write: true }) || undefined }));
    return undefined;
  }
};

/** A failed act's title, from the verb work-kit hands over ("archive", "mark it read"): "Did not archive". */
export const failedLine = (failed: string): string => `Did not ${failed}`;

export const MailReadThread = createContext<string | null>(null);

/** Mailbox also reads ahead one thread in each direction. Only the open one needs its calendar files. */
export function invitationReader(inner: MailClient, convexUrl: string): MailClient["useMailThread"] {
  return function useMailThread(id, from) {
    const view = inner.useMailThread(id, from);
    const actions = inner.useMailActions();
    const open = useContext(MailReadThread);
    return useInvitations(view, !!id && id === open, actions, convexUrl);
  };
}

/** Scope a deferred read mark to the Mailbox that still has that thread open. */
export function RevealMailbox(props: ComponentProps<typeof Mailbox>) {
  return createElement(MailReadThread.Provider, { value: props.nav.threadId }, createElement(Mailbox, props));
}

/** A job's own default for a new mail's From (newMailFrom.ts), answered over any mail client. */
export function jobFrom(inner: MailClient, job: string): Required<Pick<MailClient, "useNewMailFrom">> {
  return {
    useNewMailFrom(selected) {
      const accounts = inner.useMailAccounts();
      const settings = inner.useMailSettings();
      return accounts ? newMailFrom(accounts, job, selected, lastSentFrom(job), settings?.defaultAccountId) : undefined;
    },
  };
}

/**
 * `scope`: the sector the client reads, or "all". A sector's client starts a new mail from the job's own
 * account (newMailFrom.ts) and keeps the one he last sent from for that job alone; "all" keeps the kit's rule.
 */
function wrapClient(env: string, inner: MailClient, scope: string, convexUrl: string): MailClient {
  const job = scope === "all" ? null : scope;
  const sentFrom = job ? (accountId: string) => rememberSentFrom(job, accountId) : undefined;
  return {
    ...inner,
    useMailThread: invitationReader(inner, convexUrl),
    ...(job ? jobFrom(inner, job) : {}),
    useMailActions() {
      const actions = inner.useMailActions();
      const convex = useConvex();
      const openId = useContext(MailReadThread);
      const pending = useRef<ThreadSummary | null>(null);
      useLayoutEffect(() => {
        if (pending.current?.id !== openId) pending.current = null;
        const resume = () => {
          if (!mayMarkRevealRead() || !pending.current) return;
          const thread = pending.current;
          pending.current = null;
          actions.markRead(thread, true, true);
        };
        resume();
        return onRevealReadChange(resume);
      }, [actions, openId]);
      return useMemo(() => ({
        ...actions,
        markRead(thread, read, quiet) {
          if (quiet && read && !mayMarkRevealRead()) {
            if (thread.id === openId) pending.current = thread;
            return;
          }
          if (pending.current?.id === thread.id) pending.current = null;
          actions.markRead(thread, read, quiet);
        },
        // The kit draws "Download original" only on a mail LifeOS received itself.
        exportEml(messageId) {
          void write({ message: "Original saved to Downloads", failed: "download the original", run: () => saveOriginal(convex, messageId) });
        },
      } satisfies typeof actions), [actions, openId, convex]);
    },
    useOutboxActions() {
      const actions = inner.useOutboxActions();
      return useMemo(() => sendThroughHost(env, actions, sentFrom), [actions]);
    },
  };
}

const clients = new Map<string, MailClient>();

/**
 * The mail client for a host's LifeOS at `convexUrl`, one per sector it reads (`scope`: the session's sector,
 * "all" for the whole session): made once, then the same object every time. A client keeps the first page of
 * each list it last showed, so two sectors never share one, or one sector's mail would stand in for the other's.
 */
export function mailClientFor(env: string, convexUrl: string, scope: string): MailClient {
  const key = `${env}|${convexUrl}|${scope}`;
  let client = clients.get(key);
  if (!client) {
    // A sender or recipient who is one of the sector's people is a press into People (people.ts).
    const people = mailPeopleFor(scope);
    client = wrapClient(env, createLifeosMailClient({ convexUrl, write, ...(people ? { people } : {}) }), scope, convexUrl);
    clients.set(key, client);
  }
  return client;
}
