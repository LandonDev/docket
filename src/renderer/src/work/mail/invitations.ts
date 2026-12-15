import { useEffect, useMemo, useRef, useState } from "react";
import { loadBytes, type MailActions, type MailAttachment, type MailInvite, type MailThreadView } from "work-kit/mail";

// Match work-kit's calendarFile: its card takes the place of this exact attachment.
const calendarFile = (file: MailAttachment) => /^text\/calendar\b/i.test(file.contentType) || /\.ics$/i.test(file.name);
const MAX_BYTES = 256 * 1024;

async function readInvite(url: string, convexUrl: string, signal: AbortSignal) {
  const file = await loadBytes(url, async (at) => {
    const source = new URL(at);
    if (source.origin !== new URL(convexUrl).origin || !source.pathname.startsWith("/api/storage/")) throw new Error("Not a mail file");
    const res = await fetch(at, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal });
    if (!res.ok || Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error("Cannot read calendar");
    return res.blob();
  });
  if (signal.aborted || file.size > MAX_BYTES) return;
  const { calendarInvite } = await import("./calendarInvite");
  return calendarInvite(await file.text());
}

/** LifeOS can deliver an attachment before (or without) the event. Only fetch for the open reader, never its neighbours. */
export function useInvitations(
  view: MailThreadView | null | undefined,
  open: boolean,
  actions: Pick<MailActions, "requestAttachments">,
  convexUrl: string,
) {
  const id = open ? view?.thread.id : undefined;
  const tried = useRef(new Set<string>());
  const [cards, setCards] = useState<Map<string, MailInvite>>(() => new Map());
  const files = useMemo(() => {
    const parts = new Map<string, MailAttachment>();
    if (id && view) {
      for (const message of view.messages) {
        if (message.invite) continue;
        const file = message.attachments.find(calendarFile);
        if (file && file.size <= MAX_BYTES) parts.set(message.id, file);
      }
    }
    return parts;
  }, [id, view]);

  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    tried.current.clear();
    setCards((current) => current.size ? new Map() : current);
    return () => active.abort();
  }, [id, convexUrl]);

  useEffect(() => {
    const signal = controller.current!.signal;
    for (const [messageId, file] of files) {
      if (!file.url && file.fetch) continue;
      const key = JSON.stringify([messageId, file.partId, file.url]);
      if (tried.current.has(key)) continue;
      tried.current.add(key);
      if (!file.url) {
        actions.requestAttachments(messageId, [file.partId]);
        continue;
      }
      void readInvite(file.url, convexUrl, signal).then((invite) => {
        if (invite && !signal.aborted) setCards((current) => new Map(current).set(key, invite));
      }).catch(() => {}); // The file stays available for a manual retry.
    }
  }, [actions, files, convexUrl]);

  return useMemo(() => {
    if (!view || !files.size || !cards.size) return view;
    const messages = view.messages.map((message) => {
      const file = files.get(message.id);
      const invite = file && cards.get(JSON.stringify([message.id, file.partId, file.url]));
      return invite ? { ...message, invite } : message;
    });
    return { ...view, messages };
  }, [cards, view, files]);
}
