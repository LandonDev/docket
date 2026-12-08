import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import type { ThreadResource } from "@shared/contract-resources";
import type { Look, LookBuilt, LookPoint, ThreadLooks } from "@shared/looks";
import { imageDataFor } from "../chrome/lightboxStore";
import { registry } from "./connection";
import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import type { ForwardHost } from "@server/shared/contract-ports";
import { rowOpen } from "./devPorts";
import { portForwardsStore, startPortForwards } from "./portForwards";
import { macBridgeStore } from "./macBridge";
import { isWebMode } from "./nativeWeb";
import { afterOpen } from "./tcserver/openPhase";
import { startThreadResources, threadResourcesStore } from "./threadResources";

/**
 * The renderer's copy of each prototype thread's looks (src/main/server/looks.ts,
 * docs/agents/prototype-threads.md): fetched once per thread on first use,
 * then kept current by the `looks` push its host sends when a look is pinned
 * or picked. The thread's own host answers, so a box thread's looks come
 * over its link like the rest of its content; a look's pictures are files on
 * that host, read through the lightbox's cache (`imageDataFor`).
 */

type Listener = () => void;

const docs = new Map<string, ThreadLooks>();
const pending = new Map<string, Promise<ThreadLooks | null>>();
const listeners = new Map<string, Set<Listener>>();
/** Every change to any thread's looks in this window, and its count: the Prototypes place reads its rows again on one. */
const anyListeners = new Set<Listener>();
let version = 0;

const keyOf = (environmentId: string, sessionId: string): string => `${environmentId}\u0000${sessionId}`;

function put(environmentId: string, doc: ThreadLooks): void {
  const key = keyOf(environmentId, doc.sessionId);
  docs.set(key, doc);
  version += 1;
  for (const l of listeners.get(key) ?? []) l();
  for (const l of anyListeners) l();
}

function subscribe(key: string, listener: Listener): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) listeners.delete(key);
  };
}

/** Fetch (or re-fetch) a thread's looks from its host. */
export function loadLooks(environmentId: string, sessionId: string): Promise<ThreadLooks | null> {
  const key = keyOf(environmentId, sessionId);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const p = (async () => {
    try {
      const doc = (await registry.linkOf(environmentId).request("looks.get", { sessionId })) as ThreadLooks;
      put(environmentId, doc);
      return doc;
    } catch {
      // An older host has no looks: the thread draws as a chat.
      return null;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, p);
  return p;
}

/**
 * A thread's looks, live; `undefined` until the host answered. Read from the
 * host each time a view of the thread mounts, so a pin or a pick made while
 * this window's link was down shows when he opens the thread again; the
 * push keeps it current in between.
 */
export function useLooks(environmentId: string | null | undefined, sessionId: string | null | undefined): ThreadLooks | undefined {
  const key = environmentId && sessionId ? keyOf(environmentId, sessionId) : null;
  const doc = useSyncExternalStore(
    (cb) => (key ? subscribe(key, cb) : () => {}),
    () => (key ? docs.get(key) : undefined),
  );
  useEffect(() => {
    if (environmentId && sessionId) void loadLooks(environmentId, sessionId);
  }, [environmentId, sessionId]);
  return doc;
}

/** Whether an address is on this computer's loopback, where a look's endpoint must vouch for it; any other opens as written. */
export function onLoopback(url: string): boolean {
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Whether a look's address is live at its own thread's endpoint now, as main reads the endpoints for a ticket
 * (`look-live:reachable`): Open live asks before it opens, so a server that stopped since the ledger last said opens
 * nothing. True where the window has no way to ask (the web window holds the press anyway).
 */
export async function lookReachable(url: string, sessionId: string): Promise<boolean> {
  const bridge = typeof window === "undefined" ? undefined : window.tcLook;
  if (!bridge?.reachable) return true;
  return bridge.reachable(url, sessionId).catch(() => false);
}

/** His pick ("Build this") of the picture he sees (`rev`): the host starts the implementation thread and answers it. */
export async function buildLook(environmentId: string, sessionId: string, look: Pick<Look, "id" | "rev">, notes?: string): Promise<LookBuilt> {
  return (await registry.linkOf(environmentId).request("looks.build", { sessionId, lookId: look.id, ...(look.rev ? { rev: look.rev } : {}), ...(notes ? { notes } : {}) })) as LookBuilt;
}

/** He writes a note on a look, or on a point of it: kept with the look at once, sent with `sendLookNotes`. */
export async function noteLook(
  environmentId: string,
  sessionId: string,
  lookId: string,
  note: { text: string; point?: LookPoint; rev?: string; size?: string; theme?: string },
): Promise<void> {
  put(environmentId, (await registry.linkOf(environmentId).request("looks.note", { sessionId, lookId, ...note })) as ThreadLooks);
}

/** He takes back a note that has not been sent. */
export async function removeLookNote(environmentId: string, sessionId: string, noteId: string): Promise<void> {
  put(environmentId, (await registry.linkOf(environmentId).request("looks.note.remove", { sessionId, noteId })) as ThreadLooks);
}

/** Every unsent note reaches the thread as one message of his. */
export async function sendLookNotes(environmentId: string, sessionId: string): Promise<void> {
  put(environmentId, (await registry.linkOf(environmentId).request("looks.notes.send", { sessionId })) as ThreadLooks);
}

/**
 * The looks of every prototype thread of a project on one host (the
 * Prototypes place), kept as each thread's own copy so a view of one of
 * them and the place read the same looks; an older host answers none.
 */
export async function loadProjectLooks(environmentId: string, projectId: string): Promise<ThreadLooks[]> {
  const docs = (await registry.linkOf(environmentId).request("looks.list", { projectId })) as ThreadLooks[];
  for (const doc of docs) put(environmentId, doc);
  return docs;
}

/** A thread's looks as this window holds them now, without a read (the Prototypes place, after `loadProjectLooks`). */
export const looksHeld = (environmentId: string, sessionId: string): ThreadLooks | undefined => docs.get(keyOf(environmentId, sessionId));

const subscribeAny = (listener: Listener): (() => void) => {
  anyListeners.add(listener);
  return () => anyListeners.delete(listener);
};

/** A number that moves whenever any thread's looks do: a list of many threads reads `looksHeld` again on it. */
export function useLooksVersion(): number {
  return useSyncExternalStore(subscribeAny, () => version);
}

/** Test seam: a push landed (what registry.onLink wires below). */
export function applyLooksPush(environmentId: string, doc: ThreadLooks): void {
  put(environmentId, doc);
}

/** Test seam: forget everything (a module-level store). */
export function resetLooksStore(): void {
  docs.clear();
  pending.clear();
  opens.clear();
  version += 1;
}

/** How many times each host's link has opened: a picture that failed while its host was away is read again when the count moves. */
const opens = new Map<string, number>();
const openListeners = new Set<Listener>();

/** A host's link opened (what registry.onLink wires below; a test's seam too). */
export function linkOpened(environmentId: string): void {
  opens.set(environmentId, (opens.get(environmentId) ?? 0) + 1);
  for (const l of openListeners) l();
}

const subscribeOpens = (listener: Listener): (() => void) => {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
};

/** The threads of one host that a view on screen follows now. */
function followed(environmentId: string): string[] {
  const prefix = `${environmentId}\u0000`;
  return [...listeners.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

registry.onLink((link, event) => {
  if (event !== "added") return;
  link.onPush((push) => {
    if (push.push === "looks") put(link.environmentId, push.looks);
  });
  // A link that comes back missed the pushes sent while it was down: the looks on screen are read again, and so are
  // the pictures that failed while it was away.
  link.onOpen(() =>
    afterOpen(link, async () => {
      linkOpened(link.environmentId);
      await Promise.all(followed(link.environmentId).map((sessionId) => loadLooks(link.environmentId, sessionId)));
    }),
  );
});

// ── a look's picture ──────────────────────────────────────────────────

export type LookImage = {
  src: string | null;
  state: "loading" | "ready" | "failed";
  /** The picture drawn from `src` could not be decoded: it reads as failed until another arrives. */
  fail: () => void;
};

/** `part`: the small copy is drawn and the picture itself could not be read. */
type Held = { src: string | null; state: LookImage["state"]; part?: boolean };
const LOADING: Held = { src: null, state: "loading" };
const FAILED: Held = { src: null, state: "failed" };

/**
 * A look's picture as a data URL from its host: the small copy first when
 * there is one (`first`), then the picture itself in its place, so a tile is
 * never empty while the larger file crosses the link. Once the picture
 * itself is drawn a late small copy never takes its place. `failed` when
 * neither could be read (the thread's attachments were swept, the host was
 * away) or what came was no picture; a read that failed, the picture's own
 * under a small copy included, is made again when the host's link next
 * opens.
 */
export function useLookImage(environmentId: string, path: string | undefined, first?: string): LookImage {
  const [image, setImage] = useState<{ key: string; value: Held }>({ key: "", value: LOADING });
  const key = `${environmentId}\u0000${path ?? ""}\u0000${first ?? ""}`;
  // A read that failed is made again when its host's link next opens; a picture already drawn is left alone.
  const opened = useSyncExternalStore(subscribeOpens, () => opens.get(environmentId) ?? 0);
  const failed = path !== undefined && image.key === key && (image.value.state === "failed" || !!image.value.part);
  const [attempt, setAttempt] = useState(0);
  const seen = useRef(opened);
  useEffect(() => {
    if (seen.current === opened) return;
    seen.current = opened;
    if (failed) setAttempt((n) => n + 1);
  }, [opened, failed]);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let whole = false;
    const show = (src: string | null, final: boolean): void => {
      if (!live || (!final && whole)) return;
      if (final && src) whole = true;
      setImage((had) => {
        if (src) return { key, value: { src, state: "ready" } };
        // The small copy failing is no failure while the picture itself may still arrive.
        if (!final) return had.key === key ? had : { key, value: LOADING };
        return had.key === key && had.value.src ? { key, value: { ...had.value, part: true } } : { key, value: FAILED };
      });
    };
    if (first && first !== path) void imageDataFor(environmentId, first).then((src) => show(src, false));
    void imageDataFor(environmentId, path).then((src) => show(src, true));
    return () => {
      live = false;
    };
  }, [environmentId, path, first, key, attempt]);
  const fail = useCallback(() => setImage((had) => (had.key === key ? { key, value: FAILED } : had)), [key]);
  if (!path) return { ...FAILED, fail };
  const { src, state } = image.key === key ? image.value : LOADING;
  return { src, state, fail };
}

// ── a look running live ───────────────────────────────────────────────

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
const NO_ROWS: readonly ThreadResource[] = [];

/**
 * Where a look's live address opens in this window's browser, or null when
 * it cannot. An address on its host's loopback opens only while that host
 * holds a live `port` row at its number filed under the look's own thread:
 * as written on that host's own window, and through the Mac's forward of
 * that port from another (lib/devPorts.ts `rowOpen`: the same number, or the
 * next free one). A server that stopped, a port filed under another thread
 * and one not forwarded here open nothing. Any other address opens as
 * written.
 */
export function lookOpenUrl(
  url: string,
  environmentId: string,
  rows: readonly ThreadResource[],
  localId: string | null,
  threadId: string,
  /** This Mac's forwards as they stand now (lib/portForwards.ts); absent where the window has none to read. */
  forwarding?: readonly ForwardHost[],
): string | null {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  if (at.protocol !== "http:" && at.protocol !== "https:") return null;
  if (!LOOPBACK.has(at.hostname)) return at.href;
  const number = at.port || (at.protocol === "https:" ? "443" : "80");
  const own = environmentId === LOCAL_ENVIRONMENT_ID || environmentId === localId;
  // The look's own thread's server, live on its host: the endpoint the fence would grant, and no other.
  const row = rows.find((r) => r.kind === "port" && !r.removedAt && r.identifier === number && r.sessionId === threadId && (own || r.environmentId === environmentId));
  if (!row) return null;
  if (own) return at.href;
  // From another host, the forward this Mac holds now: a row keeps the number it last heard, and a link that dropped
  // took the forward down before the host could say so.
  const host = forwarding?.find((h) => h.environmentId === environmentId);
  const held = host?.connected && host.enabled ? host.forwards.find((f) => f.port === Number(number) && f.macPort !== null && !f.error) : undefined;
  if (forwarding && !held) return null;
  const open = held ? { url: `http://localhost:${held.macPort}` } : rowOpen(row, localId);
  if (!open) return null;
  // The forward carries the connection as it is: the address keeps its own scheme, and takes this computer's name and port.
  const here = new URL(open.url);
  at.hostname = here.hostname;
  at.port = here.port;
  return at.href;
}

/** `lookOpenUrl` for a look on screen, following the hosts' port rows: a string, so a push that moves nothing redraws nothing. */
export function useLookOpenUrl(url: string | undefined, environmentId: string, threadId: string): string | null {
  useEffect(() => startThreadResources(), []);
  useEffect(() => startPortForwards(), []);
  const localId = useStore(macBridgeStore, (s) => s.localId);
  // The forwards as they stand, once this Mac's server has said them (an older one says none: the rows stand in).
  const hosts = useStore(portForwardsStore, (s) => s.hosts);
  const forwarding = hosts.length ? hosts : undefined;
  return useStore(threadResourcesStore, (s) => (url && !isWebMode() ? lookOpenUrl(url, environmentId, s.bySession[threadId] ?? NO_ROWS, localId, threadId, forwarding) : null));
}
