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
 */

export const BATCH = 20;
export const WAIT_MS = 120;
/** how long a refused workspace is left alone, and how long a failed ask holds its addresses */
const REFUSED_MS = 3_600_000;
const FAILED_MS = 10 * 60_000;
/** the most pictures one workspace keeps as blob URLs; past it the oldest is let go */
export const PICTURES_KEPT = 300;

export type Ask = (addresses: string[]) => Promise<Record<string, OfficeFace>>;

const bytesOf = (b64: string): Uint8Array<ArrayBuffer> => {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/** One workspace's faces: what its host answered, by address, and the batch on its way. */
export function makeHostFaces(ask: Ask, now: () => number = Date.now): HostFaces & { pending(): number } {
  const known = new Map<string, { url: string | null; until: number }>();
  const pending = new Set<string>();
  const wakes = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let asking = false;
  let refusedUntil = 0;

  const settle = (address: string, url: string | null, until: number): void => {
    const was = known.get(address)?.url;
    known.delete(address);
    // An answer that ran out keeps its picture until the new one says otherwise: no flash back to initials.
    known.set(address, { url, until });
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
    try {
      const got = await ask(batch);
      for (const a of batch) {
        const face = got[a];
        const url = face?.bytes && face.type ? URL.createObjectURL(new Blob([bytesOf(face.bytes)], { type: face.type })) : null;
        // An answer with no picture keeps one already shown: "not now" from the box never takes a face away.
        settle(a, url ?? known.get(a)?.url ?? null, face?.until ?? now() + FAILED_MS);
      }
    } catch {
      // A refusal is the workspace's, not an address's: nothing more is asked for a while, and nothing is said.
      refusedUntil = now() + REFUSED_MS;
      pending.clear();
      for (const a of batch) settle(a, known.get(a)?.url ?? null, now() + FAILED_MS);
    } finally {
      asking = false;
      for (const wake of wakes) wake();
      if (pending.size) timer = setTimeout(() => void flush(), WAIT_MS);
    }
  };

  return {
    subscribe(wake) {
      wakes.add(wake);
      return () => void wakes.delete(wake);
    },
    get: (address) => known.get(address.trim().toLowerCase())?.url ?? undefined,
    want(raw) {
      const address = raw.trim().toLowerCase();
      const k = known.get(address);
      if ((k && k.until > now()) || pending.has(address) || now() < refusedUntil) return;
      pending.add(address);
      timer ??= setTimeout(() => void flush(), WAIT_MS);
    },
    pending: () => pending.size,
  };
}

const workspaces = new Map<string, HostFaces>();

/** The faces of a workspace on a host, one store for the window's life, so a face seen once shows from the first frame. */
export function hostFacesFor(env: string, workspaceId: string): HostFaces {
  const key = `${env}|${workspaceId}`;
  let faces = workspaces.get(key);
  if (!faces) {
    faces = makeHostFaces((addresses) => registry.linkOf(env).request<Record<string, OfficeFace>>("work.office.faces", { workspaceId, addresses }));
    workspaces.set(key, faces);
  }
  return faces;
}
