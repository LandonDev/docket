import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { sessionStore, useWanted } from "./tcserver/store";

/**
 * `@thread:<id>` tokens: a thread mentioned from the composer rides to
 * the server as the token plus a thread attachment, and reads back in the
 * transcript as the thread's title. An id nobody knows (a deleted thread, one
 * on a host this window does not hold) is never on screen: the bubble draws it
 * as a muted "Thread" chip that opens nothing; links and copies keep the token.
 * A thread on another host than the one the message runs on is
 * `@thread:<host>:<id>`, the host's own id (`env_…`): that host reads it
 * there (docs/box.md "One project across hosts: threads see each other").
 * The store is keyed by bare session id, so titles and chips use that.
 */

const THREAD_TOKEN = /@thread:((?:env_[A-Za-z0-9_-]{22}:)?[\w-]{6,})/g;
const THREAD_HREF = "#thread:";

export type TitleOf = (id: string) => string | undefined;

/** A mention's title is undefined when no thread by that id is known. */
export type ThreadMentionPart = { text: string } | { id: string; title: string | undefined };

/** What a token names: the session, and its host when the token carries one. */
export type ThreadRef = { sessionId: string; hostId?: string };

function parseRef(ref: string): ThreadRef {
  const at = ref.indexOf(":");
  return at < 0 ? { sessionId: ref } : { sessionId: ref.slice(at + 1), hostId: ref.slice(0, at) };
}

/** The token the composer inserts: the host rides only when the thread lives on another host than the draft's. */
export function threadToken(sessionId: string, threadHostId: string | undefined, draftHostId: string | undefined): string {
  const foreign = threadHostId?.startsWith("env_") && threadHostId !== draftHostId;
  return foreign ? `@thread:${threadHostId}:${sessionId}` : `@thread:${sessionId}`;
}

/** Unique references in the text, in order, each with the host its token names. */
export function threadRefsInText(text: string): ThreadRef[] {
  const refs: ThreadRef[] = [];
  for (const m of text.matchAll(THREAD_TOKEN)) {
    const ref = parseRef(m[1]!);
    if (!refs.some((r) => r.sessionId === ref.sessionId && r.hostId === ref.hostId)) refs.push(ref);
  }
  return refs;
}

/** Unique thread ids mentioned in the text, in order. */
export function threadMentionsInText(text: string): string[] {
  const ids: string[] = [];
  for (const { sessionId } of threadRefsInText(text)) {
    if (!ids.includes(sessionId)) ids.push(sessionId);
  }
  return ids;
}

/** The threads these rows mention, past the rows `read` holds, which it then holds too: a long chat's rows are read once. */
export function threadMentionsInRows(rows: readonly { text: string }[], read: WeakSet<object>): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (read.has(row)) continue;
    read.add(row);
    if (row.text && hasThreadMention(row.text)) for (const id of threadMentionsInText(row.text)) ids.add(id);
  }
  return [...ids];
}

/** Asks for the threads a chat's loaded rows mention in one go, so a scroll meets their names; a row that mounts asks for its own. */
export function useRowMentions(rows: readonly { text: string }[]): void {
  const read = useRef(new WeakSet<object>());
  useEffect(() => {
    sessionStore.want(threadMentionsInRows(rows, read.current));
  }, [rows]);
}

/** Split text so thread tokens can render as chips, known or not (an unknown one has no title). */
export function threadMentionParts(text: string, titleOf: TitleOf): ThreadMentionPart[] {
  const parts: ThreadMentionPart[] = [];
  let cursor = 0;
  for (const m of text.matchAll(THREAD_TOKEN)) {
    const id = parseRef(m[1]!).sessionId;
    const title = titleOf(id) || undefined;
    if (m.index > cursor) parts.push({ text: text.slice(cursor, m.index) });
    parts.push({ id, title });
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length || parts.length === 0) parts.push({ text: text.slice(cursor) });
  return parts;
}

/** Known tokens become `[@title](#thread:id)` links for the markdown renderer. */
export function threadMentionsToLinks(text: string, titleOf: TitleOf): string {
  return text.replace(THREAD_TOKEN, (token, ref: string) => {
    const id = parseRef(ref).sessionId;
    const title = titleOf(id);
    return title ? `[@${title}](${THREAD_HREF}${id})` : token;
  });
}

/** Known tokens become `@title`, for copies and plain text. */
export function threadMentionsToTitles(text: string, titleOf: TitleOf): string {
  return text.replace(THREAD_TOKEN, (token, ref: string) => {
    const title = titleOf(parseRef(ref).sessionId);
    return title ? `@${title}` : token;
  });
}

/** Every token, known or not, becomes the name `nameOf` gives it, with no `@`. */
export function threadMentionsToNames(text: string, nameOf: (id: string) => string): string {
  return text.replace(THREAD_TOKEN, (_token, ref: string) => nameOf(parseRef(ref).sessionId));
}

/** The thread id an href points at, when it is one of ours. */
export function threadIdFromHref(href: string | undefined): string | undefined {
  return href?.startsWith(THREAD_HREF) ? href.slice(THREAD_HREF.length) : undefined;
}

export function hasThreadMention(text: string): boolean {
  return text.includes("@thread:");
}

export const storeTitleOf: TitleOf = (id) => sessionStore.metaOf(id)?.title;

const subscribeMetas = (l: () => void): (() => void) => sessionStore.onMetaChange(l);

/** Titles for the threads a text mentions, re-rendering only when one of them changes. */
export function useThreadTitles(text: string): TitleOf {
  return useTitlesOf(hasThreadMention(text) ? threadMentionsInText(text) : []);
}

/** `storeTitleOf` under a name of its own for each set of titles: what a compiled component keeps by the function it
 *  was read with is read again when a title lands. */
const titlesAt = (_titles: string): TitleOf => (id) => storeTitleOf(id);

/** Titles for a known set of thread ids, re-rendering only when one changes; an archived thread's is asked for. */
export function useTitlesOf(ids: readonly string[]): TitleOf {
  useWanted(ids);
  const snapshot = () => ids.map((id) => `${id}=${storeTitleOf(id) ?? ""}`).join("|");
  const titles = useSyncExternalStore(subscribeMetas, snapshot, snapshot);
  return useMemo(() => titlesAt(titles), [titles]);
}
