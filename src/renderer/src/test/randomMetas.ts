import { SessionMetaSchema } from "@shared/wireSchemas";
import type { SessionMeta } from "../lib/tcserver/types";

/** Every field a host sends of a thread, and the store's own `environmentId`. */
export const META_FIELDS = [...Object.keys(SessionMetaSchema.shape), "openedRepos", "environmentId"] as (keyof SessionMeta)[];

export type Rand = () => number;
/** The same run every time (mulberry32). */
export function seeded(seed: number): Rand {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(rand: Rand, from: readonly T[]): T => from[Math.floor(rand() * from.length)];
const STATUSES = ["starting", "running", "waiting", "watching", "queued", "paused", "stopped", "error", "idle", "done"] as const;
export const MASTERS = 3;

/** One value a host could send for a field, for thread `i`: masters first, then threads under them, agents and loose ones. */
function valueOf(field: keyof SessionMeta, i: number, rand: Rand): unknown {
  const flag = () => rand() < 0.3;
  switch (field) {
    case "id": return `t${i}`;
    case "environmentId": return "local";
    // An earlier thread, so no chain ever loops.
    case "parentId": return i >= MASTERS && rand() < 0.25 ? `t${Math.floor(rand() * i)}` : null;
    case "masterId": return i >= MASTERS && rand() < 0.5 ? `t${Math.floor(rand() * MASTERS)}` : null;
    case "isMaster": return i < MASTERS && rand() < 0.95;
    case "planThreadId": return i > MASTERS && rand() < 0.15 ? `t${MASTERS + Math.floor(rand() * (i - MASTERS))}` : null;
    case "projectId": return rand() < 0.3 ? `p${Math.floor(rand() * 4)}` : null;
    case "workspaceId": return rand() < 0.8 ? `w${Math.floor(rand() * 5)}` : null;
    case "cwd": return `/w${Math.floor(rand() * 5)}`;
    case "status": return pick(rand, STATUSES);
    case "threadType": return pick(rand, ["implementation", "planning", "prototype", "chat"]);
    case "scope": return pick(rand, ["code", "work", undefined]);
    case "archived": return rand() < 0.1;
    case "createdAt": return 1000 + i;
    case "updatedAt": case "readAt": case "lastEventAt": case "planCompletedAt": return 1 + Math.floor(rand() * 500);
    case "busySince": case "pausedAt": case "frozenActiveElapsed": case "treeFrozenActiveElapsed": return flag() ? 1 + Math.floor(rand() * 500) : null;
    case "failure": return flag() ? { kind: pick(rand, ["rate_limited", "crashed"]), summary: `s${rand()}`, at: Math.floor(rand() * 500), ...(flag() ? { limit: { window: "five_hour", resetsAt: Math.floor(rand() * 500) } } : {}) } : null;
    case "background": return flag() ? { tasks: flag() ? [{ id: "b", kind: pick(rand, ["shell", "monitor"]), description: "a server", startedAt: 1 }] : [], agents: flag() ? ["a"] : [], batch: null, watchingSince: null } : null;
    case "tasks": return flag() ? { done: 1, total: 1 + Math.floor(rand() * 9), current: `c${rand()}` } : null;
    case "context": return { tokens: Math.floor(rand() * 1e6), window: 1_000_000 };
    case "clearedNeed": return flag() ? { at: 1, sends: [`s${rand()}`] } : undefined;
    case "provider": return pick(rand, ["claude", "codex"]);
    case "permission": return pick(rand, ["ask", "edits", "full"]);
    case "after": return flag() ? `t${Math.floor(rand() * i)}` : null;
    case "pinned": case "fast": case "ultrafast": case "context1m": case "canContinue": case "treeCanContinue": case "agentAsks": case "serverAsks":
    case "treeHasLiveWork": case "treeHasPaused": case "landing": case "unreported": return flag();
    case "title": case "model": case "activity": case "statusDetail": case "nativeId": case "account": case "planPath": return `${field} ${Math.floor(rand() * 1000)}`;
    case "implementationId": return flag() ? "x" : null;
    case "startedBy": return i >= MASTERS && flag() ? "t0" : null;
    case "reasoning": return "high";
    case "agentType": return "implementer";
    case "activityKind": return pick(rand, ["think", "edit", null]);
    case "unreadVersion": return Math.floor(rand() * 9);
    default: return undefined;
  }
}

export const randomMeta = (i: number, rand: Rand): SessionMeta =>
  Object.fromEntries(META_FIELDS.map((field) => [field, valueOf(field, i, rand)])) as unknown as SessionMeta;

/** The thread with every field outside `list` dealt again: what a reader of `list` must not notice. */
export function junkOutside(meta: SessionMeta, list: readonly (keyof SessionMeta)[], rand: Rand): SessionMeta {
  const i = Number(meta.id.slice(1));
  const out: Record<string, unknown> = { ...meta };
  for (const field of META_FIELDS) if (!list.includes(field) && field !== "environmentId") out[field] = valueOf(field, i, rand);
  return out as unknown as SessionMeta;
}

/** The next push of a thread: mostly what a busy one sends (its context, step or tasks), at times any one field. */
export function nextPush(meta: SessionMeta, rand: Rand): SessionMeta {
  const i = Number(meta.id.slice(1));
  const field = rand() < 0.6 ? pick(rand, ["context", "activity", "statusDetail", "tasks", "lastEventAt"] as const) : pick(rand, META_FIELDS.filter((f) => f !== "id" && f !== "environmentId" && f !== "createdAt"));
  return { ...meta, [field]: valueOf(field, i, rand) };
}
