import { useLayoutEffect } from "react";
import type { OfficeFace } from "@shared/contract-work-office";
import { registry } from "../../lib/connection";
import type { HostFaces } from "./face";

/**
 * Purdue senders' faces from the box (docs/agents/work-mail.md "Faces"): a face LifeOS holds no picture of asks the
 * workspace's host (`work.office.faces`), which reads the directory photo through his own Outlook on the web and keeps
 * it there. Asks go in batches of at most 20, a moment after the faces that want them mount; each address is asked once
 * and again only after its answer ran out. A picture is drawn from a blob URL (the page's policy lets no picture load
 * from the web). A host that refuses the workspace (its mail does not go through Outlook on the box, or it has no
 * Outlook) is not asked again for an hour, and its faces stay initials, with no word: Connections says what is missing.
 *
 * His entering the Mail view, or its window coming forward after 15 idle minutes, is his own act (`opened`): the next
 * batch says so (`open`), and the host may start its stopped browser for it, once in ten minutes. The faces on screen
 * whose answer was "not now" are asked again then; a photo or a "none" still holding is not, so a screen whose faces
 * are all answered sends nothing and starts nothing. Nothing else here ever says `open`: not a face, not a paint.
 */

export const BATCH = 20;
export const WAIT_MS = 120;
/** how long a refused workspace is left alone, and how long a failed ask holds its addresses */
const REFUSED_MS = 3_600_000;
const FAILED_MS = 10 * 60_000;
/** the most pictures one workspace keeps as blob URLs; past it the oldest is let go */
export const PICTURES_KEPT = 300;
/** how long an opening stays with the next batch: the faces of a view he entered mount just after it */
export const OPEN_HOLD_MS = 2000;
/** how long the window must have been away for its coming forward to count as an opening */
export const AWAY_MS = 15 * 60_000;

export type Ask = (addresses: string[], open: boolean) => Promise<Record<string, OfficeFace>>;
/** What a store holds, in counts alone (no address): the window's `__boxFaces()` and a failed ask's stall line. */
export type BoxFacesCounts = { known: number; pictures: number; later: number; pending: number; shown: number; asks: number; failures: number; refusedForMs: number; lastError: string | null };
export type BoxFaces = HostFaces & { opened(): void; pending(): number; counts(): BoxFacesCounts };

const bytesOf = (b64: string): Uint8Array<ArrayBuffer> => {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/** One workspace's faces: what its host answered, by address, and the batch on its way. */
export function makeHostFaces(ask: Ask, now: () => number = Date.now, onFail?: (words: string, counts: BoxFacesCounts) => void): BoxFaces {
  const known = new Map<string, { url: string | null; until: number; later: boolean }>();
  const pending = new Set<string>();
  /** the addresses of the faces on screen now, each with how many show it */
  const shown = new Map<string, number>();
  let openUntil = 0;
  let asks = 0;
  let failures = 0;
  let lastError: string | null = null;
  const wakes = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let asking = false;
  let refusedUntil = 0;

  const settle = (address: string, url: string | null, until: number, later = false): void => {
    const was = known.get(address)?.url;
    known.delete(address);
    // An answer that ran out keeps its picture until the new one says otherwise: no flash back to initials.
    known.set(address, { url, until, later });
    if (was && was !== url) URL.revokeObjectURL(was);
    let pictures = [...known.values()].filter((k) => k.url).length;
    for (const [a, k] of known) {
      if (pictures <= PICTURES_KEPT) break;
      if (!k.url) continue;
      URL.revokeObjectURL(k.url);
      known.delete(a);
      pictures--;
    }
  };

  const flush = async (): Promise<void> => {
    timer = null;
    if (asking || !pending.size) return;
    asking = true;
    const batch = [...pending].slice(0, BATCH);
    for (const a of batch) pending.delete(a);
    // His opening goes with one batch only.
    const open = now() < openUntil;
    openUntil = 0;
    asks++;
    try {
      const got = await ask(batch, open);
      for (const a of batch) {
        const face = got[a];
        const url = face?.bytes && face.type ? URL.createObjectURL(new Blob([bytesOf(face.bytes)], { type: face.type })) : null;
        // An answer with no picture keeps one already shown: "not now" from the box never takes a face away.
        settle(a, url ?? known.get(a)?.url ?? null, face?.until ?? now() + FAILED_MS, !face || !!face.later);
      }
    } catch (err) {
      // A refusal is the workspace's, not an address's: nothing more is asked for a while, and nothing is said to him.
      // It is said to us: its words (never an address) in the console, the window's stalls.log and the counts.
      refusedUntil = now() + REFUSED_MS;
      failures++;
      lastError = (err instanceof Error ? err.message : String(err)).slice(0, 200);
      console.warn(`work.office.faces failed: ${lastError}`);
      onFail?.(lastError, counts());
      pending.clear();
      for (const a of batch) settle(a, known.get(a)?.url ?? null, now() + FAILED_MS, true);
    } finally {
      asking = false;
      for (const wake of wakes) wake();
      if (pending.size) timer = setTimeout(() => void flush(), WAIT_MS);
    }
  };

  /** Whether a face's answer still holds: a picture, or a "none" or "not now" inside its time (an opening asks "not now" again). */
  const holds = (address: string, opening: boolean): boolean => {
    const k = known.get(address);
    return !!k && k.until > now() && !(opening && k.later && !k.url);
  };
  const ask1 = (address: string): void => {
    pending.add(address);
    timer ??= setTimeout(() => void flush(), WAIT_MS);
  };

  const counts = (): BoxFacesCounts => {
    const all = [...known.values()];
    return {
      known: all.length,
      pictures: all.filter((k) => k.url).length,
      later: all.filter((k) => k.later && !k.url).length,
      pending: pending.size,
      shown: shown.size,
      asks,
      failures,
      refusedForMs: Math.max(0, refusedUntil - now()),
      lastError,
    };
  };

  return {
    counts,
    subscribe(wake) {
      wakes.add(wake);
      return () => void wakes.delete(wake);
    },
    get: (address) => known.get(address.trim().toLowerCase())?.url ?? undefined,
    want(raw) {
      const address = raw.trim().toLowerCase();
      shown.set(address, (shown.get(address) ?? 0) + 1);
      if (!holds(address, now() < openUntil) && !pending.has(address) && now() >= refusedUntil) ask1(address);
      return () => {
        const n = (shown.get(address) ?? 1) - 1;
        if (n > 0) return void shown.set(address, n);
        shown.delete(address);
        // Its last face left before the batch went: it is not asked for (a guest removed, a row scrolled away).
        pending.delete(address);
      };
    },
    opened() {
      if (now() < refusedUntil) return;
      openUntil = now() + OPEN_HOLD_MS;
      for (const address of shown.keys()) if (!holds(address, true) && !pending.has(address)) ask1(address);
    },
    pending: () => pending.size,
  };
}

/** A host as the asking needs it: its id, whether its link is up, and a request. */
export type FaceHost = { environmentId: string; connected: boolean; request<T>(method: string, params: unknown): Promise<T> };

/**
 * Who answers a workspace's faces: its own host, else (its Outlook on the web is on another host of his: his Mac's
 * Purdue Mail, the box's Outlook) the first other connected host that answers for the workspace's sector, kept for
 * the next asks. Every host refusing is the own host's refusal.
 */
export function facesAsker(own: () => FaceHost, others: () => FaceHost[], workspaceId: string, sector: string | null): Ask {
  let via: FaceHost | null = null;
  return async (addresses, open) => {
    const base = { addresses, ...(open ? { open } : {}) };
    if (via && sector) {
      try {
        return await via.request<Record<string, OfficeFace>>("work.office.faces", { ...base, sector });
      } catch {
        via = null;
      }
    }
    const home = own();
    try {
      return await home.request<Record<string, OfficeFace>>("work.office.faces", { ...base, workspaceId });
    } catch (err) {
      if (!sector) throw err;
      for (const host of others()) {
        if (host.environmentId === home.environmentId || !host.connected) continue;
        try {
          const got = await host.request<Record<string, OfficeFace>>("work.office.faces", { ...base, sector });
          via = host;
          return got;
        } catch {
          // not this one: no Outlook on the web there, or its sector's mail goes elsewhere
        }
      }
      throw err;
    }
  };
}

const workspaces = new Map<string, BoxFaces>();

/** The faces of a workspace on a host, one store for the window's life, so a face seen once shows from the first frame. */
export function hostFacesFor(env: string, workspaceId: string, sector: string | null = null): BoxFaces {
  const key = `${env}|${workspaceId}`;
  let faces = workspaces.get(key);
  if (!faces) {
    faces = makeHostFaces(
      facesAsker(() => registry.linkOf(env), () => registry.links(), workspaceId, sector),
      Date.now,
      // One line in this computer's stalls.log per failed ask, so "why no pictures" takes one look.
      (words, c) =>
        void registry
          .primary()
          .request("stall.report", { line: `faces-failed method=work.office.faces host=${env} failures=${c.failures} asks=${c.asks} words=${encodeURIComponent(words)}` })
          .catch(() => undefined),
    );
    workspaces.set(key, faces);
    installReport();
  }
  return faces;
}

/** Every workspace's store in counts, by `host|workspace`: `window.__boxFaces()` for a CDP look (no address in it). */
export const boxFacesReport = (): Record<string, BoxFacesCounts> => Object.fromEntries([...workspaces].map(([key, f]) => [key, f.counts()]));
function installReport(): void {
  const w = globalThis as { __boxFaces?: typeof boxFacesReport };
  w.__boxFaces ??= boxFacesReport;
}

/**
 * The Mail view's openings: its entering (a layout effect, so it is armed before its faces' own effects ask; a view
 * kept hidden runs its effects again when he comes back to it) and its window coming forward after AWAY_MS away.
 */
export function useMailOpened(faces: BoxFaces): void {
  useLayoutEffect(() => {
    faces.opened();
    let awayAt: number | null = document.hasFocus() ? null : Date.now();
    const away = () => {
      if (awayAt === null) awayAt = Date.now();
    };
    const back = () => {
      if (awayAt !== null && Date.now() - awayAt >= AWAY_MS) faces.opened();
      awayAt = null;
    };
    window.addEventListener("blur", away);
    window.addEventListener("focus", back);
    return () => {
      window.removeEventListener("blur", away);
      window.removeEventListener("focus", back);
    };
  }, [faces]);
}
