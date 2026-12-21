import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { BrowserDriver, BrowserState } from "@shared/contract-work-browser";
import type { OutboxItem } from "@shared/contract-work-outbox";
import type { HeldRef } from "@shared/work";
import { registry } from "../../lib/connection";
import { awaitHandBack, trackHandBack } from "../../lib/driveHold";
import { isTransientTakeOverError, TAKE_OVER_RETRY_MS, TAKE_OVER_TIMEOUT_MS } from "../../lib/takeOver";

/**
 * The browser kind's reads and presses (docs/agents/work-browser.md): who
 * drives a thread's browser (`work.browser.state` once, then the
 * `work.browser` push) and the thread's held computer acts
 * (`work.outbox.list`, then the `work.outbox` push), asked again when the
 * socket comes back. A read that fails leaves what was there; a first read
 * that fails says so (`error`), with a way to ask again.
 */

/** Who asks for a thread's browser state, by host and thread: Retry asks again for every reader of it (the bar and the body alike). */
const readers = new Map<string, Set<() => Promise<void>>>();

export interface BrowserRead {
  state: BrowserState | null;
  /** why the first read failed, while nothing has been read; kept while Retry asks again */
  error: string | null;
  /** asks again; settles once that read answers or fails */
  retry(): Promise<void>;
}

export function useBrowserState(env: string, sessionId: string): BrowserRead {
  const [state, setState] = useState<BrowserState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${env}\n${sessionId}`;
  useEffect(() => {
    const link = registry.linkOf(env);
    let live = true;
    const load = (): Promise<void> =>
      link.request<BrowserState>("work.browser.state", { sessionId }).then(
        (s) => {
          if (!live) return;
          setState(s);
          setError(null);
        },
        (err: unknown) => void (live && setError(err instanceof Error ? err.message : String(err))),
      );
    const set = readers.get(key) ?? new Set();
    readers.set(key, set.add(load));
    void load();
    const offPush = link.onPush((push) => {
      if (push.push !== "work.browser" || push.state.sessionId !== sessionId) return;
      setState(push.state);
      setError(null);
    });
    const offOpen = link.onOpen(() => void load());
    return () => {
      live = false;
      set.delete(load);
      if (!set.size) readers.delete(key);
      offPush();
      offOpen();
    };
  }, [env, sessionId, key]);
  // One function per thread, so a state line that holds it is not set again on every render. The failure stays, the
  // press spinning, until the reads answer.
  const retry = useCallback(async () => {
    await Promise.all([...(readers.get(key) ?? [])].map((load) => load()));
  }, [key]);
  return { state, error: state ? null : error, retry };
}

/**
 * The thread host's held computer acts: every waiting one (few), and the
 * pane's last decided ones for the line after a press. Kept current by the
 * outbox's push.
 */
export function useHeldActs(env: string, pane: string): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    const link = registry.linkOf(env);
    let live = true;
    const list = (params: Record<string, unknown>): Promise<OutboxItem[]> =>
      link.request<{ items: OutboxItem[] }>("work.outbox.list", params).then(
        (a) => a.items.filter((i) => i.kind === "computer.act"),
        () => [],
      );
    const load = (): void =>
      void Promise.all([list({ show: "waiting" }), list({ show: "decided", sessionId: pane, limit: 10 })]).then(([waiting, decided]) => live && setItems([...waiting, ...decided]));
    load();
    const offPush = link.onPush((push) => {
      if (push.push !== "work.outbox" || !push.item || push.item.kind !== "computer.act") return;
      const item = push.item;
      setItems((was) => [item, ...was.filter((i) => !(i.ref.at === "host" && item.ref.at === "host" && i.ref.id === item.ref.id))]);
    });
    const offOpen = link.onOpen(load);
    return () => {
      live = false;
      offPush();
      offOpen();
    };
  }, [env, pane]);
  return items;
}

function raceTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms));
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Take over or Hand back the pane's page: serializes against pending hand-back and retries transient drops within a bounded deadline. */
export async function setDriver(env: string, sessionId: string, driver: BrowserDriver): Promise<void> {
  const computer = `browser:${sessionId}`;
  const key = `${env}\n${computer}`;
  if (driver === "agent") {
    await trackHandBack(key, () => registry.linkOf(env).request("computer.drive", { computer, driver }));
    return;
  }
  const deadlineAt = Date.now() + TAKE_OVER_TIMEOUT_MS;
  await raceTimeout(awaitHandBack(key), Math.max(250, deadlineAt - Date.now()), "Timed out waiting for the previous Hand back");
  let attempted = false;
  for (let attempt = 0; ; attempt++) {
    const left = deadlineAt - Date.now();
    if (left <= 0) {
      if (attempted) void trackHandBack(key, () => registry.linkOf(env).request("computer.drive", { computer, driver: "agent" }, { timeoutMs: 4_000 })).catch(() => undefined);
      throw new Error("Did not answer in time");
    }
    attempted = true;
    try {
      await raceTimeout(registry.linkOf(env).request("computer.drive", { computer, driver }, { timeoutMs: left }), left, "Did not answer in time");
      return;
    } catch (err) {
      if (!isTransientTakeOverError(err) || attempt >= TAKE_OVER_RETRY_MS.length || Date.now() >= deadlineAt) {
        if (attempted && isTransientTakeOverError(err)) {
          void trackHandBack(key, () => registry.linkOf(env).request("computer.drive", { computer, driver: "agent" }, { timeoutMs: 4_000 })).catch(() => undefined);
        }
        throw err;
      }
      const wait = Math.min(TAKE_OVER_RETRY_MS[attempt]!, Math.max(0, deadlineAt - Date.now()));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** His press on the held submit: it runs once, as it was held, if the page still shows what he saw. */
export function submitHeld(env: string, item: Pick<OutboxItem, "ref" | "updatedAt">): Promise<OutboxItem> {
  // `rev`: the item as the bar showed it; a row that moved since is refused rather than run unseen.
  return registry.linkOf(env).request<OutboxItem>("work.outbox.send", { ref: item.ref, rev: item.updatedAt });
}

export function discardHeld(env: string, item: Pick<OutboxItem, "ref" | "updatedAt">): Promise<OutboxItem> {
  return registry.linkOf(env).request<OutboxItem>("work.outbox.discard", { ref: item.ref, rev: item.updatedAt });
}

/** The held page's picture, for a desktop that cannot draw the live window (the box, the browser /ui): null when none was kept. */
export async function heldPicture(env: string, ref: HeldRef): Promise<string | null> {
  const item = await registry.linkOf(env).request<OutboxItem>("work.outbox.get", { ref });
  const picture = (item.payload as { picture?: { mimeType: string; data?: string } | null } | null)?.picture;
  if (!picture) return null;
  // A picture the act kept whose bytes did not come is a failure, never "none kept" (the Outbox's rule).
  if (!picture.data) throw new Error("The picture's bytes did not come");
  return `data:${picture.mimeType};base64,${picture.data}`;
}

/** The held page's picture as the body draws it: undefined while it comes, "failed" when the read or the drawing failed, null when none was kept. */
export interface HeldPictureRead {
  src: string | null | undefined | "failed";
  /** the image has drawn */
  loaded: boolean;
}

export interface HeldPicture extends HeldPictureRead {
  retry(): void;
  onLoad(): void;
  onError(): void;
}

/**
 * One read of a held page's picture, by host and act, shared by the body that
 * draws it and the bar whose primary waits on it: his press approves what he
 * has seen, so the verb stays off while the picture comes or failed.
 */
const pictures = new Map<string, { read: HeldPictureRead; subs: Set<() => void>; reading: boolean }>();
const NONE: HeldPictureRead = { src: null, loaded: false };

function pictureEntry(key: string) {
  let entry = pictures.get(key);
  if (!entry) pictures.set(key, (entry = { read: { src: undefined, loaded: false }, subs: new Set(), reading: false }));
  return entry;
}

function setPicture(key: string, read: HeldPictureRead): void {
  const entry = pictures.get(key);
  if (!entry) return;
  entry.read = read;
  entry.subs.forEach((fn) => fn());
}

function readPicture(key: string): void {
  const entry = pictures.get(key);
  if (!entry || entry.reading || entry.read.src !== undefined) return;
  entry.reading = true;
  const [env, ref] = key.split("\n") as [string, string];
  heldPicture(env, JSON.parse(ref) as HeldRef).then(
    (src) => {
      entry.reading = false;
      setPicture(key, { src, loaded: false });
    },
    () => {
      entry.reading = false;
      setPicture(key, { src: "failed", loaded: false });
    },
  );
}

export function useHeldPicture(env: string, ref: HeldRef | null): HeldPicture {
  // Read by the ref's key: a push that rewrites the same item fetches nothing again.
  const key = ref ? `${env}\n${JSON.stringify(ref)}` : null;
  const subscribe = useCallback(
    (fn: () => void) => {
      if (!key) return () => undefined;
      const entry = pictureEntry(key);
      entry.subs.add(fn);
      readPicture(key);
      return () => {
        entry.subs.delete(fn);
        // The last reader gone, the next one reads it afresh.
        if (!entry.subs.size && pictures.get(key) === entry) pictures.delete(key);
      };
    },
    [key],
  );
  const read = useSyncExternalStore(subscribe, () => (key ? (pictures.get(key)?.read ?? PENDING) : NONE));
  const retry = useCallback(() => {
    if (!key) return;
    setPicture(key, { src: undefined, loaded: false });
    readPicture(key);
  }, [key]);
  const onLoad = useCallback(() => {
    const was = key ? pictures.get(key)?.read : undefined;
    if (key && was && typeof was.src === "string" && was.src !== "failed" && !was.loaded) setPicture(key, { src: was.src, loaded: true });
  }, [key]);
  const onError = useCallback(() => key && setPicture(key, { src: "failed", loaded: false }), [key]);
  return { ...read, retry, onLoad, onError };
}

const PENDING: HeldPictureRead = { src: undefined, loaded: false };

/** Whether what his press approves is on screen: the kept picture has drawn, or none was kept. */
export const pictureShown = (p: HeldPictureRead): boolean => p.src === null || (typeof p.src === "string" && p.src !== "failed" && p.loaded);

/**
 * Whether the body's live view of a thread's browser has a frame on screen, by host and thread: once he has taken over a
 * held submit, the bar's primary approves the live window he sees, so it waits on that view's first frame. A skeleton, a
 * stream that ended or failed, or no live view at all reads as not drawn.
 */
const liveDrawn = new Map<string, boolean>();
const liveSubs = new Set<() => void>();

export function setLiveDrawn(key: string, drawn: boolean): void {
  if ((liveDrawn.get(key) ?? false) === drawn) return;
  if (drawn) liveDrawn.set(key, true);
  else liveDrawn.delete(key);
  liveSubs.forEach((fn) => fn());
}

const subscribeLive = (fn: () => void): (() => void) => {
  liveSubs.add(fn);
  return () => liveSubs.delete(fn);
};

export function useLiveDrawn(key: string): boolean {
  return useSyncExternalStore(subscribeLive, () => liveDrawn.get(key) ?? false);
}

/**
 * Take over pressed in this window's bar, by host and thread: the body's live picture takes the keyboard once his keys
 * reach the page, as the Computers stage's does. Dropped when the press fails or he hands back first.
 */
const focusOnDrive = new Set<string>();
export const wantDriveFocus = (key: string, want: boolean): void => void (want ? focusOnDrive.add(key) : focusOnDrive.delete(key));
/** Whether the picture should take the keyboard now; answered once a press. */
export const takeDriveFocus = (key: string): boolean => focusOnDrive.delete(key);
