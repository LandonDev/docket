import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMinute } from "../tasks/minute";
import { makeFunctionReference } from "convex/server";
import { loadBytes } from "work-kit/mail/lib/bytes";
import { messagesPaneOf, type SectorKey } from "@shared/work";
import type { MessagesDraftsAnswer, MessagesSendAnswer } from "@shared/contract-work-messages";
import { isChatSource, REPLY_MAY_HAVE_GONE, type ChatDetail, type ChatDraft, type ChatFile, type ChatHit, type ChatMessage, type ChatRow, type ChatSourceState } from "@shared/work/messages";
import { loadToast } from "../../components/ui/toaster";
import { ConnectionLostError, registry, TimeoutError } from "../../lib/connection";
import { saveDownload } from "../../lib/native";
import { workErrorWords } from "../../lib/workErrorWords";
import { useTitlesOf, type TitleOf } from "../../lib/threadMentions";
import { shell } from "../../stores/shell";
import { openItem } from "../canvas/store";
import { discardItem, editItem, fetchItem, notSentWords, outboxNow, sendItem, useOutbox, wantOutboxItem, wentOut, type HostItem } from "../outbox/store";
import { lifeosHostName, sessionWaits, sessionWords, useLifeosQuery, type LifeosQuery, type LifeosSession } from "../shell/lifeos";
import { connectingWords } from "../shell/lifeosWords";
import { useHostLinkDown } from "../shell/hostLinkDown";
import type { MessagesData, Paged, ThreadDraft } from "./data";
import { discardRefusal } from "./drafts";
import { chatFileSource, fileVerb, viewKind } from "./files";
import type { ChatFilter } from "./model";

/**
 * The seam answered from LifeOS (docs/agents/work-messages.md "The view"):
 * live queries on the workspace's own sector session, so the view can list no
 * other job's chat, and the read mark written there. Every send goes through
 * the host (`work.messages.*`); a thread's held reply is the Outbox's own
 * item, pressed as the Outbox presses it.
 */

type Page<T> = { page: T[]; isDone: boolean; continueCursor: string };
type SourceRow = { _id: string; kind: string; label: string; status: string; lastSyncAt?: number; reportedAt?: number; error?: string; enabled?: boolean; sector?: string };

/** The list grows by this many conversations as he nears its end; a conversation by this many messages as he scrolls up. */
export const CHAT_PAGE = 100;
export const MESSAGE_PAGE = 50;

/** A live query, or none while `args` is null: a session with no client waits and asks nothing. */
function useQuery<T>(session: LifeosSession, name: string, args: Record<string, unknown> | null): LifeosQuery<T> {
  return useLifeosQuery<T>(args ? session : { ...session, client: null, state: "connecting" }, name, args ?? {});
}

/**
 * A live query that keeps its last answer for the same `key` while the host's link is down: the frame's line over the
 * view names the host (`HostLinkLine`), so the rows stay under it, never a "did not load" with a Retry that can only
 * fail. A failure on an open link is said as before.
 */
function useKeptWhileDown<T>(env: string, key: string, query: LifeosQuery<T>): LifeosQuery<T> {
  const [kept, setKept] = useState<{ key: string; value: T } | null>(null);
  const ready = query.status === "ready" ? query.value : undefined;
  if (query.status === "ready" && (kept?.key !== key || kept.value !== ready)) setKept({ key, value: query.value });
  const linkDown = !!useHostLinkDown(env);
  if (query.status === "failed" && linkDown && kept?.key === key) return { status: "ready", value: kept.value };
  return query;
}

/**
 * One paged live query, grown in place: `more` asks for `step` more, and
 * while the bigger answer is on its way the smaller one stays on screen.
 * `reset` names what the pages belong to; a new one starts over. While the
 * host's link is down a failed read keeps the rows it last had (`useKeptWhileDown`).
 */
function usePaged<T>(session: LifeosSession, env: string, name: string, args: Record<string, unknown> | null, step: number, reset: string): LifeosQuery<Paged<T>> {
  const [want, setWant] = useState({ reset, count: step });
  const count = want.reset === reset ? want.count : step;
  const query = useQuery<Page<T>>(session, name, args ? { ...args, paginationOpts: { numItems: count, cursor: null } } : null);
  const held = useRef<{ reset: string; value: Paged<T> } | null>(null);
  const ready = query.status === "ready" ? query.value : null;
  const value = useMemo<Paged<T> | null>(() => {
    if (!ready) return null;
    // One ask a page: until the answer fills what was asked, asking again changes nothing.
    const more = (): void =>
      setWant((w) => {
        const asked = w.reset === reset ? w.count : step;
        return ready.isDone || ready.page.length < asked ? w : { reset, count: asked + step };
      });
    return { rows: ready.page, done: ready.isDone, more };
  }, [ready, reset, step]);
  if (value) held.current = { reset, value };
  const linkDown = !!useHostLinkDown(env);
  if (!args) return { status: "loading" };
  // A failure on an open link is said; under a down link the rows last read stay.
  if (query.status === "failed" && !linkDown) return query;
  if (value) return { status: "ready", value };
  const kept = held.current?.reset === reset ? held.current.value : null;
  return kept ? { status: "ready", value: kept } : query.status === "failed" ? query : { status: "loading" };
}



/** The source rows of this job that are chat, as the sync line and the empty list read them. */
export function chatSources(rows: readonly SourceRow[], sector: SectorKey): ChatSourceState[] {
  return rows
    .filter((row) => isChatSource(row.kind) && row.enabled !== false && (!row.sector || row.sector === sector))
    .map((row) => ({
      kind: row.kind as ChatSourceState["kind"],
      label: row.label,
      status: row.status === "error" ? "error" : row.status === "ok" ? "ok" : "idle",
      lastSyncAt: row.lastSyncAt,
      reportedAt: row.reportedAt,
      error: row.error,
    }));
}

export function liveData(session: LifeosSession, sector: SectorKey, env: string, workspaceId: string): MessagesData {
  /** A call to the host, refused in its own words (LifeOS's sentence where LifeOS said no). */
  const host = async <T = unknown>(method: string, args: Record<string, unknown>): Promise<T> => {
    try {
      return await registry.linkOf(env).request<T>(method, args);
    } catch (err) {
      throw new Error(workErrorWords(err) || "The host did not answer");
    }
  };
  const write = (name: string, id: string, failed: string, onFailed?: () => void): void => {
    const client = session.client;
    if (!client) return void onFailed?.();
    client.mutation(makeFunctionReference<"mutation">(name), { id }).catch(() => {
      onFailed?.();
      void loadToast().then((toast) => toast.error(failed));
    });
  };
  return {
    useChats: (filter: ChatFilter) => usePaged<ChatRow>(session, env, "chats:list", { sector, filter }, CHAT_PAGE, filter),
    useUnread: () => {
      const unread = useLifeosQuery<{ count: number }>(session, "chats:unread", { sector });
      return unread.status === "ready" ? unread.value.count : null;
    },
    useChat: (id: string | null) => {
      return useKeptWhileDown(env, id ?? "", useQuery<ChatDetail | null>(session, "chats:get", id ? { id } : null));
    },
    useMessages: (chatId: string | null) => usePaged<ChatMessage>(session, env, "chats:messages", chatId ? { chatId } : null, MESSAGE_PAGE, chatId ?? ""),
    useSources: () => {
      const rows = useLifeosQuery<SourceRow[]>(session, "sources:list", {});
      const value = rows.status === "ready" ? rows.value : null;
      const sources = useMemo(() => (value ? chatSources(value, sector) : null), [value]);
      if (rows.status === "failed") return rows;
      return sources ? { status: "ready", value: sources } : { status: "loading" };
    },
    useSearch: (text: string) => {
      const query = text.trim();
      const hits = useQuery<ChatHit[]>(session, "chats:search", query ? { sector, text: query, limit: 50 } : null);
      return query ? hits : { status: "ready", value: [] };
    },
    useDrafted: () => {
      const held = useHeldReplies(env, workspaceId);
      const copies = useCopyDrafts(env, workspaceId);
      // The row's mark says a draft waits: a held reply whose press failed is the Outbox's to say, not the row's.
      return useMemo(() => new Set([...held.flatMap((item) => (item.state === "held" ? (chatOf(item) ?? []) : [])), ...copies.map((d) => d.chatId)]), [held, copies]);
    },
    useNow: useMinute,
    markRead: (chatId: string) => write("chats:markRead", chatId, "Couldn't mark it read"),
    markUnread: (chatId: string, onFailed?: () => void) => write("chats:markUnread", chatId, "Couldn't mark it unread", onFailed),
    send: async (chatId, text) => {
      try {
        await registry.linkOf(env).request<MessagesSendAnswer>("work.messages.send", { workspaceId, chatId, text });
      } catch (err) {
        throw sendFailure(err);
      }
    },
    undo: async (chatId, id) => {
      try {
        return (await registry.linkOf(env).request<{ text: string }>("work.messages.undo", { workspaceId, chatId, id })).text;
      } catch (err) {
        // Read as his Send's: an answer lost after the request went may hide a reply LifeOS took back.
        throw sendFailure(err);
      }
    },
    retry: async (chatId, id) => {
      await host("work.messages.retry", { workspaceId, chatId, id });
    },
    useDrafts: (chatId) => {
      const held = useHeldReplies(env, workspaceId);
      const copies = useCopyDrafts(env, workspaceId);
      const titleOf = useTitlesOf([...held.filter((item) => chatOf(item) === chatId), ...copies.filter((d) => d.chatId === chatId)].flatMap((each) => (each.sessionId ? [each.sessionId] : [])));
      return useMemo(
        () =>
          chatId
            ? [
                ...held.filter((item) => chatOf(item) === chatId).map((item) => heldDraft(item, titleOf)),
                ...copies.filter((d) => d.chatId === chatId).map((d): ThreadDraft => ({ id: d.id, held: false, text: d.text, threadId: d.sessionId, ...(threadTitle(titleOf, d.sessionId, d.thread) ? { thread: threadTitle(titleOf, d.sessionId, d.thread) } : {}) })),
              ]
            : [],
        [held, copies, chatId, titleOf],
      );
    },
    sendDraft: async (draft, text) => {
      const item = heldItem(env, draft.id);
      if (!item) throw new Error("This draft is no longer waiting");
      const payload = (item.payload ?? {}) as { text?: string };
      const pressed = payload.text === text ? item : { ...(await editItem(item, { ...payload, text })), environmentId: env };
      const after = await sendItem(pressed);
      if (!wentOut(after)) throw Object.assign(new Error(notSentWords(after)), { failed: after.state === "failed", unknown: after.outcomeUnknown === true });
    },
    openOutbox: (draft) => {
      // That very item, in whichever tab holds it, whatever tab was open last.
      if (draft.outboxKey) wantOutboxItem(draft.outboxKey);
      shell.openOutbox();
    },
    saveDraft: async (draft, text) => {
      const item = heldItem(env, draft.id);
      if (!item) throw new Error("This draft is no longer waiting");
      const payload = (item.payload ?? {}) as { text?: string };
      if (payload.text !== text) await editItem(item, { ...payload, text });
    },
    draftState: async (draft) => {
      // A copy-only draft's list is the host's whole: one not in it is gone.
      if (!draft.held) return copyDrafts.get(draftsKey(env, workspaceId))?.some((d) => d.id === draft.id) ? "waiting" : "done";
      try {
        const item = await fetchItem(env, { at: "host", id: draft.id });
        return item.state === "held" || item.state === "failed" || item.state === "sending" ? "waiting" : "done";
      } catch {
        return "unknown";
      }
    },
    dropDraft: async (draft) => {
      if (draft.held) {
        // An item the list no longer holds was decided elsewhere, or is on its way: nothing was discarded here, so nothing
        // settles (the field keeps its words until the list says what became of it).
        const item = heldItem(env, draft.id);
        if (!item) throw new Error("This draft is no longer waiting");
        // Read what the host answered: only a discarded item is settled; one already sending or sent is refused.
        const refusal = discardRefusal(await discardItem(item));
        if (refusal) throw new Error(refusal);
      } else {
        await host("work.messages.dropDraft", { workspaceId, id: draft.id });
        void loadCopyDrafts(env, workspaceId);
      }
    },
    requestFiles: async (messageId) => {
      const client = session.client;
      // A session with no client says its true state (`sessionWords`, the computer named), never a sign-out it is not.
      if (!client) throw new Error(sessionWaits(session) ? connectingWords(lifeosHostName(session.environmentId)) : sessionWords(session));
      await client.mutation(makeFunctionReference<"mutation">("chats:requestFiles"), { messageId });
    },
    // One file by its id, on the workspace's sector session: LifeOS's `chats:file` row (status and address).
    useFile: (fileId) => useQuery<ChatFile | null>(session, "chats:file", fileId ? { id: fileId } : null),
    fileVerb,
    openFile: (chatId, messageId, file) => {
      const kind = viewKind(file);
      if (kind) {
        // The host may refuse the tab (it is away, or the pane reads no chat): say so, or the press looks dead.
        openItem(env, messagesPaneOf(workspaceId), { kind, source: chatFileSource(chatId, messageId, file), title: file.name.slice(0, 200) }).catch((err: unknown) =>
          loadToast().then((toast) => toast.error(workErrorWords(err) || `Couldn't open ${file.name}`)),
        );
        return;
      }
      void saveFile(file).then(
        (saved) => loadToast().then((toast) => (saved ? toast("Saved to Downloads") : toast.error(`${file.name} is still on its way from LifeOS`))),
        () => loadToast().then((toast) => toast.error(`Couldn't save ${file.name}`)),
      );
    },
  };
}

/**
 * His Send's (or Undo's) failure as the composer must read it: refused (nothing was queued; the words go back in the field), or
 * `unknown` (LifeOS may have queued them): the host said so (REPLY_MAY_HAVE_GONE), or its answer never came after the
 * request went out (a timeout, a socket that closed under it). A link that was down never sent the request at all.
 */
export function sendFailure(err: unknown): Error {
  const words = workErrorWords(err) || "The host did not answer";
  const lost = err instanceof TimeoutError || (err instanceof ConnectionLostError && err.message === "connection closed");
  const unknown = lost || words.startsWith(REPLY_MAY_HAVE_GONE);
  return Object.assign(new Error(lost ? `${REPLY_MAY_HAVE_GONE}: the host did not answer` : words), unknown ? { unknown: true } : {});
}

// ── Files ──

/** Saves a stored file to Downloads under its own name; false while LifeOS has not stored it yet. */
async function saveFile(file: ChatFile): Promise<boolean> {
  if (!file.url) return false;
  const blob = await loadBytes(file.url);
  await saveDownload(file.name, new Uint8Array(await blob.arrayBuffer()));
  return true;
}

// ── A thread's drafts ──

const chatOf = (item: HostItem): string | undefined => ((item.payload ?? {}) as { chatId?: string }).chatId;
/** A thread's title, from the host's own threads first, else the name the draft kept. */
const threadTitle = (titleOf: TitleOf, sessionId: string | null, kept?: string): string | undefined => (sessionId ? titleOf(sessionId)?.trim() : undefined) || kept?.trim() || undefined;
const heldDraft = (item: HostItem, titleOf: TitleOf): ThreadDraft => {
  // Sending (pressed elsewhere): still the item's until the list says how it ended.
  const title = threadTitle(titleOf, item.sessionId);
  return {
    id: item.ref.id,
    held: true,
    text: String(((item.payload ?? {}) as { text?: unknown }).text ?? ""),
    threadId: item.sessionId,
    ...(title ? { thread: title } : {}),
    outboxKey: `${item.environmentId}:${item.ref.at}:${item.ref.id}`,
    ...(item.state === "sending" ? { sending: true } : {}),
    ...(item.state === "failed" ? { failed: item.error ?? "It couldn't be sent", ...(item.outcomeUnknown ? { unknown: true } : {}) } : {}),
  };
};
const heldItem = (env: string, id: string): HostItem | undefined => outboxNow().waiting.find((item) => item.environmentId === env && item.ref.id === id && item.kind === "chat.reply");

/**
 * This workspace's held replies still waiting, those whose press failed, and those a press elsewhere is sending now, from
 * the Outbox's own list of the host: a sending one is not gone until the list says how it ended.
 */
function useHeldReplies(env: string, workspaceId: string): readonly HostItem[] {
  const { waiting } = useOutbox();
  return useMemo(
    () => waiting.filter((item) => item.environmentId === env && item.workspaceId === workspaceId && item.kind === "chat.reply" && (item.state === "held" || item.state === "failed" || item.state === "sending")),
    [waiting, env, workspaceId],
  );
}

// The copy-only drafts a workspace holds, read once, again on the host's `work.messages` push, and again each time the link
// opens: a read that failed while it was down (or a push lost with it) is asked for once it is back.
const copyDrafts = new Map<string, readonly ChatDraft[]>();
const copyListeners = new Set<() => void>();
const watchedDrafts = new Set<string>();
const NO_COPIES: readonly ChatDraft[] = [];
const draftsKey = (env: string, workspaceId: string): string => `${env}\u0000${workspaceId}`;

function loadCopyDrafts(env: string, workspaceId: string): Promise<void> {
  return registry
    .linkOf(env)
    .request<MessagesDraftsAnswer>("work.messages.drafts", { workspaceId })
    .then(
      ({ drafts }) => void copyDrafts.set(draftsKey(env, workspaceId), drafts),
      () => {},
    )
    .finally(() => {
      for (const fn of copyListeners) fn();
    });
}

function useCopyDrafts(env: string, workspaceId: string): readonly ChatDraft[] {
  const key = draftsKey(env, workspaceId);
  useEffect(() => {
    if (watchedDrafts.has(key)) return;
    watchedDrafts.add(key);
    void loadCopyDrafts(env, workspaceId);
    const link = registry.linkOf(env);
    link.onPush((push) => {
      if (push.push === "work.messages" && push.workspaceId === workspaceId) void loadCopyDrafts(env, workspaceId);
    });
    link.onOpen(() => void loadCopyDrafts(env, workspaceId));
  }, [env, workspaceId, key]);
  return useSyncExternalStore(
    (fn) => {
      copyListeners.add(fn);
      return () => void copyListeners.delete(fn);
    },
    () => copyDrafts.get(key) ?? NO_COPIES,
  );
}
