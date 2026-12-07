import { useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import type { ThreadResource } from "@shared/contract-resources";
import type { LookBuilt, ThreadLooks } from "@shared/looks";
import { imageDataFor } from "../chrome/lightboxStore";
import { registry } from "./connection";
import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import { rowOpen } from "./devPorts";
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

const keyOf = (environmentId: string, sessionId: string): string => `${environmentId}\u0000${sessionId}`;

function put(environmentId: string, doc: ThreadLooks): void {
  const key = keyOf(environmentId, doc.sessionId);
  docs.set(key, doc);
  for (const l of listeners.get(key) ?? []) l();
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

/** His pick ("Build this"): the host starts the implementation thread and answers it. */
export async function buildLook(environmentId: string, sessionId: string, lookId: string, notes?: string): Promise<LookBuilt> {
  return (await registry.linkOf(environmentId).request("looks.build", { sessionId, lookId, ...(notes ? { notes } : {}) })) as LookBuilt;
}

/** Test seam: a push landed (what registry.onLink wires below). */
export function applyLooksPush(environmentId: string, doc: ThreadLooks): void {
  put(environmentId, doc);
}

/** Test seam: forget everything (a module-level store). */
export function resetLooksStore(): void {
  docs.clear();
  pending.clear();
}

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
  // A link that comes back missed the pushes sent while it was down: the looks on screen are read again.
  link.onOpen(() =>
    afterOpen(link, async () => {
      await Promise.all(followed(link.environmentId).map((sessionId) => loadLooks(link.environmentId, sessionId)));
    }),
  );
});

// ── a look's picture ──────────────────────────────────────────────────

export type LookImage = { src: string | null; state: "loading" | "ready" | "failed" };

const LOADING: LookImage = { src: null, state: "loading" };

/**
 * A look's picture as a data URL from its host: the small copy first when
 * there is one (`first`), then the picture itself in its place, so a tile is
 * never empty while the larger file crosses the link. `failed` when neither
 * could be read (the thread's attachments were swept).
 */
export function useLookImage(environmentId: string, path: string | undefined, first?: string): LookImage {
  const [image, setImage] = useState<{ key: string; value: LookImage }>({ key: "", value: LOADING });
  const key = `${environmentId}\u0000${path ?? ""}\u0000${first ?? ""}`;
  useEffect(() => {
    if (!path) return;
    let live = true;
    const show = (src: string | null, final: boolean): void => {
      if (!live) return;
      setImage((had) => {
        if (src) return { key, value: { src, state: "ready" } };
        // The small copy failing is no failure while the picture itself may still arrive.
        if (!final) return had.key === key ? had : { key, value: LOADING };
        return had.key === key && had.value.src ? had : { key, value: { src: null, state: "failed" } };
      });
    };
    if (first && first !== path) void imageDataFor(environmentId, first).then((src) => show(src, false));
    void imageDataFor(environmentId, path).then((src) => show(src, true));
    return () => {
      live = false;
    };
  }, [environmentId, path, first, key]);
  if (!path) return { src: null, state: "failed" };
  return image.key === key ? image.value : LOADING;
}

// ── a look running live ───────────────────────────────────────────────

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/**
 * Where a look's live address opens in this window's browser, or null when
 * it cannot (its dev server has stopped, or its port is not forwarded here).
 * An address on the thread's host's loopback opens as it is on that host's
 * own window, and through the Mac's forward of that port from another
 * (lib/devPorts.ts `rowOpen`: the same number, or the next free one), found
 * by the host's live `port` row for it. Any other address opens as written.
 */
export function lookOpenUrl(url: string, environmentId: string, rows: readonly ThreadResource[], localId: string | null): string | null {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  if (at.protocol !== "http:" && at.protocol !== "https:") return null;
  if (!LOOPBACK.has(at.hostname)) return at.href;
  if (environmentId === LOCAL_ENVIRONMENT_ID || environmentId === localId) return at.href;
  const number = at.port || (at.protocol === "https:" ? "443" : "80");
  const row = rows.find((r) => r.kind === "port" && !r.removedAt && r.identifier === number && r.environmentId === environmentId);
  const open = row ? rowOpen(row, localId) : null;
  if (!open) return null;
  // The forward carries the connection as it is: the address keeps its own scheme, and takes this computer's name and port.
  const here = new URL(open.url);
  at.hostname = here.hostname;
  at.port = here.port;
  return at.href;
}

/** `lookOpenUrl` for a look on screen, following the hosts' port rows: a string, so a push that moves nothing redraws nothing. */
export function useLookOpenUrl(url: string | undefined, environmentId: string): string | null {
  useEffect(() => startThreadResources(), []);
  const localId = useStore(macBridgeStore, (s) => s.localId);
  return useStore(threadResourcesStore, (s) => (url && !isWebMode() ? lookOpenUrl(url, environmentId, Object.values(s.bySession).flat(), localId) : null));
}
