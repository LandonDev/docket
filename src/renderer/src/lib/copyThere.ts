import { useSyncExternalStore } from "react";
import { PIECE_BYTES, type CopyPieceResult, type HeldCopy } from "@shared/copyThere";
import { hostWords, takesWork } from "@shared/hostState";
import type { HostKind } from "@shared/computerKind";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection";
import type { Environment, EnvironmentStatus, Hello } from "./connection/types";
import { manageMay } from "@shared/manage";
import { hostStateNow } from "./hostState";

/**
 * Open on… a thread and Copy to… a file, onto another of his computers (lane N6, shared/copyThere.ts,
 * docs/agents/several-computers.md "Open there, copy there"). Both go on that computer's link (a relayed lane through
 * the box, lib/farHosts.ts) and are offered by the manage table, as a far computer's settings are (`farMay`). A copy is
 * a file of this window's own computer: read there in pieces and sent on piece by piece. On the giver it waits for his
 * press; there the held copies are a toast each with Keep and Discard (chrome/CopyToasts.tsx).
 */

/** The host takes `ui.open` and `copy.piece` (capabilities.ts HOST_FEATURES). */
export const COPY_FEATURE = "copy.there";

export type ThereTarget = { environmentId: string; name: string; ok: true } | { environmentId: string; name: string; ok: false; reason: string };

export type ThereDeps = {
  environments: readonly Pick<Environment, "id" | "name" | "via" | "platform">[];
  /** This window's own computer (the registry's primary). */
  primary: string;
  statusOf: (id: string) => EnvironmentStatus | undefined;
  kindOf: (id: string) => HostKind | undefined;
  /** The computer's one state as a sentence while it cannot take work, else null. */
  held: (id: string) => string | null;
};

/**
 * The computers a verb may go to from this window: every other computer it links to whose key there the manage table
 * lets do it, the box left out for Open (it has no window). One that cannot take work now is offered disabled with its
 * state, never left out; one whose Docket is older than the verb, or that this key may not reach, is not offered.
 */
export function thereTargets(method: "ui.open" | "copy.piece", d: ThereDeps): ThereTarget[] {
  const out: ThereTarget[] = [];
  for (const env of d.environments) {
    if (env.id === d.primary || env.id === LOCAL_ENVIRONMENT_ID) continue;
    if (method === "ui.open" && env.platform === "linux") continue;
    const hello: Hello | null | undefined = d.statusOf(env.id)?.lastHello;
    if (hello && !hello.features?.includes(COPY_FEATURE)) continue;
    // Through the box the manage table judges (as a far computer's settings page does, hostRpc.ts `farMay`); on a
    // computer this window links to itself, its key there: admin, which an `own` key never holds for these.
    if (hello && hello.key && !(env.via ? manageMay(hello.caps, d.kindOf(env.id), method) : hello.caps.includes("admin"))) continue;
    const reason = d.held(env.id) ?? (hello ? null : `${env.name} has not answered yet`);
    out.push(reason ? { environmentId: env.id, name: env.name, ok: false, reason } : { environmentId: env.id, name: env.name, ok: true });
  }
  return out;
}

/** The targets from the registry as it is now. */
export function thereTargetsNow(method: "ui.open" | "copy.piece"): ThereTarget[] {
  const statuses = new Map(registry.environments().map((e) => [e.id, registry.statusOf(e.id)] as const));
  return thereTargets(method, {
    environments: registry.environments(),
    primary: registry.primaryEnvironmentId,
    statusOf: (id) => statuses.get(id),
    kindOf: (id) => {
      for (const s of statuses.values()) {
        const said = s.lastHello?.kinds?.[id];
        if (said) return said.kind;
      }
      return undefined;
    },
    held: (id) => {
      const state = hostStateNow(id);
      return state && !takesWork(state.link) ? hostWords(state).sentence : null;
    },
  });
}

// ── notices: a copy under way, landed, held there, or refused; and copies held here ──

export type CopyNotice = {
  key: number;
  name: string;
  toName: string;
  to: string;
  sent: number;
  size: number | null;
  /** Where it landed there, for Open there. */
  path?: string;
  held?: boolean;
  done?: boolean;
  error?: string;
};

type State = { notices: readonly CopyNotice[]; held: readonly HeldCopy[] };
let state: State = { notices: [], held: [] };
const listeners = new Set<() => void>();
let nextKey = 1;

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const useCopyNotices = (): readonly CopyNotice[] => useSyncExternalStore(subscribe, () => state.notices);
export const useHeldCopies = (): readonly HeldCopy[] => useSyncExternalStore(subscribe, () => state.held);

function update(key: number, patch: Partial<CopyNotice>): void {
  set({ notices: state.notices.map((n) => (n.key === key ? { ...n, ...patch } : n)) });
}

export function dismissCopyNotice(key: number): void {
  set({ notices: state.notices.filter((n) => n.key !== key) });
}

/** For tests. */
export function resetCopies(): void {
  state = { notices: [], held: [] };
  nextKey = 1;
  for (const l of listeners) l();
}

type Requester = { request: <T>(method: string, params?: unknown) => Promise<T> };

const decoded = (base64: string): number => Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);

const copyId = (): string => `copy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Copy `path`, a file of this window's own computer, to `to`: each piece read here (`copy.read`) and sent there
 * (`copy.piece`) before the next is read, so a slow link holds the reads back. The notice follows it.
 */
export async function copyFileTo(
  path: string,
  to: { environmentId: string; name: string },
  links: { here: Requester; there: Requester } = { here: registry.primary(), there: registry.link(to.environmentId) ?? missing(to.name) },
): Promise<CopyPieceResult> {
  const name = path.split(/[\\/]/).pop() || path;
  const key = nextKey++;
  set({ notices: [...state.notices, { key, name, toName: to.name, to: to.environmentId, sent: 0, size: null }] });
  const copy = copyId();
  let offset = 0;
  try {
    for (;;) {
      const piece = await links.here.request<{ data: string; size: number }>("copy.read", { path, offset, length: PIECE_BYTES });
      const answer = await links.there.request<CopyPieceResult>("copy.piece", { copy, name, size: piece.size, offset, data: piece.data });
      const bytes = decoded(piece.data);
      offset += bytes;
      update(key, { sent: offset, size: piece.size });
      if (answer.done) {
        update(key, { done: true, ...("held" in answer ? { held: true } : { path: answer.path }) });
        return answer;
      }
      if (bytes === 0) throw new Error("The file changed while it was copied.");
    }
  } catch (err) {
    update(key, { error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

function missing(name: string): Requester {
  return { request: () => Promise.reject(new Error(`This window has no link to ${name}.`)) };
}

/** Open a thread (its id, its host's own id) or a copied file on `to`, in a window there. */
export function openOn(to: string, what: { thread: { id: string; host: string } } | { received: string }): Promise<null> {
  const link = registry.link(to);
  return link ? link.request<null>("ui.open", what) : Promise.reject(new Error("This window has no link to that computer."));
}

// ── copies held on this computer (the giver) for his press ──

/** Follow this window's own computer's held copies: asked when its link opens, then kept by the `copies-held` push. */
export function watchHeldCopies(): () => void {
  const link = registry.primary();
  const ask = (): void => {
    void link.request<HeldCopy[]>("copy.held", {}).then(
      (held) => set({ held }),
      () => undefined,
    );
  };
  const offs = [
    link.onPush((push) => {
      if (push.push === "copies-held") set({ held: push.held });
    }),
    link.onOpen(ask),
  ];
  if (link.connected) ask();
  return () => offs.forEach((off) => off());
}

/** His press on a held copy: Keep lands it in Received, Discard removes it. */
export function decideHeldCopy(copy: string, keep: boolean): Promise<{ path: string | null }> {
  return registry.primary().request<{ path: string | null }>("copy.decide", { copy, keep });
}
