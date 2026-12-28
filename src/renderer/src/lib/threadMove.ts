import { useSyncExternalStore } from "react";
import type { Capability } from "@server/shared/capabilities";
import type { SessionMovePreview, SessionMoveResult } from "@server/shared/contract-session-move";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection";
import type { Environment, EnvironmentStatus } from "./connection/types";
import { sessionStore } from "./tcserver/store";
import { nameInLine } from "./hostWords";
import { hostState, hostWords } from "@shared/hostState";
import type { HostKind } from "@shared/computerKind";
import type { HostEntry } from "@shared/hostFacts";
import { MOVE_FEATURE } from "@shared/moveFeature";

/**
 * Moving a thread between hosts from the desktop (docs/box.md "Moving a
 * thread between hosts"). `session.move` always goes to the desktop's own
 * server, naming the hosts by their own ids: it runs a move between itself and
 * the box, and asks the box for one to any other of his computers (lane N5).
 * While a move runs the thread's chip shows it; the result lands as a notice
 * the toasts read.
 */

export type MoveTarget = { environmentId: string; name: string; ok: true } | { environmentId: string; name: string; ok: false; reason: string };

/** A computer the box lists that is none of this window's own links (the hosts facts' rows): a target by its own id. */
export type FarComputer = { environmentId: string; name: string; kind?: HostKind; up: boolean; features?: readonly string[]; via: string };

/** The computers the box lists (lib/hostFacts.ts `rows`, by link) that are none of this window's own hosts (`ids`). */
export function farComputers(rows: Readonly<Record<string, Readonly<Record<string, HostEntry>>>>, ids: Readonly<Record<string, string>>): FarComputer[] {
  const seen = new Set(Object.values(ids));
  const out: FarComputer[] = [];
  for (const [via, list] of Object.entries(rows))
    for (const e of Object.values(list)) {
      if (seen.has(e.environmentId)) continue;
      seen.add(e.environmentId);
      out.push({ environmentId: e.environmentId, name: e.name, ...(e.kind ? { kind: e.kind } : {}), up: e.link === "up", ...(e.features ? { features: e.features } : {}), via });
    }
  return out;
}

/** What the menu needs to know about the thread. */
export type MovableThread = {
  id: string;
  environmentId: string;
  parentId?: string | null;
  status?: string;
  busy?: boolean;
  treeHasLiveWork?: boolean;
  treeHasPaused?: boolean;
  /** Unsent: a draft the server has not created (it switches host, no move). */
  draft?: boolean;
  queued?: number;
  /** A prototype that has pinned looks: they are a row and pictures of its host, and no move carries them. */
  looksPinned?: boolean;
};

const AT_REST = new Set(["idle", "error", "done"]);

/** Whether the thread itself can move now; the reason when not. */
export function threadBlocker(t: MovableThread): string | null {
  if (t.parentId) return "a subagent moves with its thread";
  if (t.status === "paused" || t.treeHasPaused) return "the thread is paused; stop it first";
  if (t.busy || t.treeHasLiveWork || (t.status && !AT_REST.has(t.status))) return "the thread is working; stop it or wait for it to finish";
  if (t.queued) return "the thread has queued messages";
  if (t.looksPinned) return "its looks stay on the computer that pinned them";
  return null;
}

/** A computer this window's link cannot reach, said in the one wording (src/shared/hostState.ts). */
const linkSentence = (e: Environment, transport: EnvironmentStatus["transport"]): string => hostWords(hostState({ id: e.id, name: e.name, link: { transport } })).sentence;

/**
 * Where a thread could go, each with why not when it cannot: this window's
 * other hosts, then every other computer of his the box lists (`far`). A move
 * needs the desktop's server and the links it runs over connected, and an
 * admin key there. A connected host whose key is not an admin key is no
 * target at all: a control the key may not use is not drawn (DESIGN "Loading
 * and empty states"); one held by a link that is down stays, with the link's
 * words. `heldOf` is the computer's one state as a sentence when it cannot take work (lib/hostState.ts: the box's word that it is gone or asleep counts too), else null.
 */
export function moveTargets(
  t: MovableThread,
  environments: readonly Environment[],
  statusOf: (id: string) => Pick<EnvironmentStatus, "transport" | "lastHello">,
  moving: boolean,
  heldOf: (id: string) => string | null = () => null,
  far: readonly FarComputer[] = [],
): MoveTarget[] {
  if (!environments.some((e) => e.id === LOCAL_ENVIRONMENT_ID)) return [];
  return [...windowTargets(t, environments, statusOf, moving, heldOf), ...farTargets(t, statusOf, moving, heldOf, far)];
}

/**
 * The box's other computers (lane N5): his own and the giving Mac, never a managed or given one (a control the key may
 * not use is not drawn), each held with its state's sentence while it cannot take work or runs a Docket that takes no
 * moves. The box carries the move, so its link must be up with an admin key.
 */
function farTargets(
  t: MovableThread,
  statusOf: (id: string) => Pick<EnvironmentStatus, "transport" | "lastHello">,
  moving: boolean,
  heldOf: (id: string) => string | null,
  far: readonly FarComputer[],
): MoveTarget[] {
  const local = statusOf(LOCAL_ENVIRONMENT_ID);
  const blocker = moving ? "a move is already running" : threadBlocker(t);
  return far.flatMap((c): MoveTarget[] => {
    if (c.kind !== "own" && c.kind !== "giver") return [];
    const box = statusOf(c.via);
    if (box.transport === "open" && box.lastHello && !box.lastHello.caps.includes("admin")) return [];
    const why =
      blocker ??
      (local.transport !== "open" || !local.lastHello
        ? "this Mac's server is not connected"
        : box.transport !== "open" || !box.lastHello
          ? "the box is not connected"
          : (heldOf(c.environmentId) ?? (!c.up ? `${c.name} is offline` : !c.features?.includes(MOVE_FEATURE) ? `${c.name} runs a Docket that takes no moved threads; update it` : null)));
    return [why ? { environmentId: c.environmentId, name: c.name, ok: false, reason: why } : { environmentId: c.environmentId, name: c.name, ok: true }];
  });
}

/** This window's own hosts: a Mac thread to each saved host, a host's thread back to the Mac, and one on a computer
 *  reached through the box (a worker, another Mac) to the box too, which carries it. */
function windowTargets(
  t: MovableThread,
  environments: readonly Environment[],
  statusOf: (id: string) => Pick<EnvironmentStatus, "transport" | "lastHello">,
  moving: boolean,
  heldOf: (id: string) => string | null,
): MoveTarget[] {
  const remote = t.environmentId === LOCAL_ENVIRONMENT_ID ? null : environments.find((e) => e.id === t.environmentId);
  const candidates = environments.filter((e) => (remote ? e.id === LOCAL_ENVIRONMENT_ID || e.id === remote.via : e.id !== LOCAL_ENVIRONMENT_ID && !e.via));
  const local = statusOf(LOCAL_ENVIRONMENT_ID);
  const blocker = moving ? "a move is already running" : threadBlocker(t);
  return candidates.flatMap((e): MoveTarget[] => {
    const peer = e.id === LOCAL_ENVIRONMENT_ID ? remote : e;
    const peerStatus = peer ? statusOf(peer.id) : null;
    const caps: Capability[] = peerStatus?.lastHello?.caps ?? [];
    const connected = !!peer && !!peerStatus && peerStatus.transport === "open" && !!peerStatus.lastHello;
    if (connected && !caps.includes("admin")) return [];
    const why =
      blocker ??
      (local.transport !== "open" || !local.lastHello
        ? "this Mac's server is not connected"
        : !peer || !peerStatus
          ? "the other computer is not known here"
          : !connected
            ? (heldOf(peer.id) ?? linkSentence(peer, peerStatus.transport === "open" ? "connecting" : peerStatus.transport))
            : heldOf(peer.id));
    return [why ? { environmentId: e.id, name: e.name, ok: false, reason: why } : { environmentId: e.id, name: e.name, ok: true }];
  });
}

/** The status dot's tone for one environment's link. */
export function hostTone(status: Pick<EnvironmentStatus, "transport" | "fresh"> | undefined): string {
  if (!status) return "bg-foreground/25";
  if (status.transport === "open") return status.fresh ? "bg-success" : "bg-success/50";
  if (status.transport === "unauthorized") return "bg-danger";
  if (status.transport === "offline") return "bg-foreground/25";
  return "bg-warning";
}

// ── the running moves and their notices ────────────────────────────────

export type MoveNotice = {
  key: number;
  sessionId: string;
  title: string;
  fromName: string;
  toName: string;
  result: SessionMoveResult | null;
  error: string | null;
};

type State = { moving: ReadonlyMap<string, string>; notices: readonly MoveNotice[] };
let state: State = { moving: new Map(), notices: [] };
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

/** Session id → the environment it is moving to, while a move runs. */
export function useMoving(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribe, () => state.moving);
}

export function useMoveNotices(): readonly MoveNotice[] {
  return useSyncExternalStore(subscribe, () => state.notices);
}

export function dismissMoveNotice(key: number): void {
  set({ notices: state.notices.filter((n) => n.key !== key) });
}

const nameOf = (id: string): string => registry.environment(id)?.name ?? id;

const files = (n: number): string => `${n} uncommitted file${n === 1 ? "" : "s"}`;

/**
 * What the move confirm says about the branch, one fact per part (the
 * branch, then the uncommitted files): `null` while the host is still
 * looking, `"error"` when it could not say. The caller sets the parts
 * apart by margin.
 */
export function movePreviewParts(p: SessionMovePreview | null | "error"): string[] {
  if (p === null) return ["Checking the branch…"];
  if (p === "error") return ["Could not read the branch; the move carries it if there is one."];
  if (!p.branch && !p.detached) return p.dirty ? ["No branch to carry", `${files(p.dirty)} stay behind`] : ["No branch to carry"];
  const what = p.branch ? `Branch ${p.branch} travels too` : "The checked-out commit travels too";
  return p.dirty ? [what, `${files(p.dirty)} ${p.dirty === 1 ? "travels" : "travel"} too`] : [what];
}

/** The one fact a finished move's toast carries under its title, when the
 *  person needs it: changes or files that did not come along, or a branch that
 *  landed somewhere other than asked. Everything else the move did is what they
 *  asked for, so it goes unsaid. */
export function moveNoticeException(n: Pick<MoveNotice, "result" | "fromName">): string | null {
  const r = n.result;
  if (!r) return null;
  const b = r.branch;
  if (b?.landing.patch === "kept") return `The patch didn't apply; it's at ${b.landing.patchPath}`;
  if (b?.landing.note) return `${b.landing.note[0].toUpperCase()}${b.landing.note.slice(1)}`;
  if (b?.patchSkipped || (!b && r.dirty.length + r.dirtyMore > 0)) return `Uncommitted changes stayed on ${nameInLine(n.fromName)}`;
  if (r.filesStayed) return `Its files and notes stayed on ${nameInLine(n.fromName)}`;
  return null;
}

/** What the confirm says about the thread's branch, asked of the host that holds the thread through the desktop's server. */
export function previewMove(sessionId: string): Promise<SessionMovePreview> {
  const from = sessionStore.environmentOf(sessionId);
  if (!from) throw new Error(`unknown session: ${sessionId}`);
  return registry.linkOf(LOCAL_ENVIRONMENT_ID).request<SessionMovePreview>("session.move.preview", { sessionId, from: sessionStore.hostIdOf(from) });
}

/** Move a thread to `to` (an environment of this window, or another computer by its own id and `toName`) through the
 *  desktop's server. A refusal is a toast unless the caller says it itself (`toastRefusal: false`, the move confirm's
 *  red line). `quiet`: one of many moves whose caller counts them; only what stayed behind is a toast. */
export async function moveThread(sessionId: string, to: string, { toastRefusal = true, toName, quiet = false }: { toastRefusal?: boolean; toName?: string; quiet?: boolean } = {}): Promise<SessionMoveResult> {
  const from = sessionStore.environmentOf(sessionId);
  if (!from) throw new Error(`unknown session: ${sessionId}`);
  const title = sessionStore.metaOf(sessionId)?.title ?? sessionStore.get(sessionId)?.title ?? "thread";
  const notice = { sessionId, title, fromName: nameOf(from), toName: toName ?? nameOf(to) };
  const moving = new Map(state.moving);
  moving.set(sessionId, to);
  set({ moving });
  try {
    const result = await registry.linkOf(LOCAL_ENVIRONMENT_ID).request<SessionMoveResult>("session.move", {
      sessionId,
      from: sessionStore.hostIdOf(from),
      to: registry.environment(to) ? sessionStore.hostIdOf(to) : to,
    });
    const said = { key: nextKey++, ...notice, result, error: null };
    if (!quiet || moveNoticeException(said)) set({ notices: [...state.notices, said] });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (toastRefusal) set({ notices: [...state.notices, { key: nextKey++, ...notice, result: null, error: message }] });
    throw err;
  } finally {
    const done = new Map(state.moving);
    done.delete(sessionId);
    set({ moving: done });
  }
}

/** Test seam. */
export function resetMoves(): void {
  state = { moving: new Map(), notices: [] };
}
