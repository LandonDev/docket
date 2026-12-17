import type { ViewPlace } from "../../lib/placeVisits";
import { returnWindow } from "../../lib/workReturn";
import { moveSavedState, type MemberRef, type WorkspaceKey, type WorkspaceTab } from "../identity";

export type { WorkspaceKey };
export type TabKey = WorkspaceTab["key"];
export type ThreadRef = { host: string; sessionId: string };
/** Native membership for activity and exact result checks. Never a tab address. */
export type WorkspaceRef = MemberRef;
export type ProjectRef = MemberRef & { projectId: string };
export type NativeTarget = MemberRef & { projectId?: string | null };
export type Page = Omit<ViewPlace, "workspaceId"> & { at?: string };
export const utilities = ["settings", "search", "inbox", "outbox", "notes", "computers", "masters", "today", "projects", "review"] as const;
export type Utility = (typeof utilities)[number];
export type Route = { version: 2 } & (
  | { kind: "workspace"; workspaceKey: TabKey; projectId?: string }
  | { kind: "page"; workspaceKey: TabKey; page: Page }
  | { kind: "thread"; thread: ThreadRef; anchor?: number; workspaceKey?: WorkspaceKey; target?: NativeTarget }
  | { kind: "chats"; workspaceKey: WorkspaceKey }
  | { kind: "overview" }
  | { kind: "utility"; utility: Utility }
);
export type Mode = "push" | "replace" | "restore";

export const id = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 512;
export const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const workspaceRef = (v: unknown): v is WorkspaceRef & Record<string, unknown> => record(v) && id(v.host) && id(v.workspaceId);
export const threadRef = (v: unknown): v is ThreadRef => record(v) && id(v.host) && id(v.sessionId);
export const refKey = (w: WorkspaceRef) => JSON.stringify([w.host, w.workspaceId]);
export const threadKey = (t: ThreadRef) => JSON.stringify([t.host, t.sessionId]);
export const tabKey = (v: unknown): v is TabKey =>
  id(v) && /^(?:code:(?:wl_[^:\s]+|[^:\s]+:[^:\s]+)|job:[^:\s]+(?::[^:\s]+)?)$/.test(v);
const key = (v: unknown): v is WorkspaceKey => v === "chats" || v === "workChats" || tabKey(v);

export function pageOf(value: unknown): Page | undefined {
  if (!record(value) || !id(value.view)) return;
  const page: Page = { view: value.view };
  for (const key of ["task", "project", "event", "person", "mail", "chat", "message", "at"] as const) {
    if (id(value[key])) page[key] = value[key];
  }
  return page;
}

export function validRoute(value: unknown): value is Route {
  if (!record(value) || value.version !== 2) return false;
  const target = value.target;
  if (target !== undefined && value.kind !== "thread") return false;
  switch (value.kind) {
    case "workspace":
      return tabKey(value.workspaceKey) && (value.projectId === undefined || id(value.projectId));
    case "thread":
      return (
        threadRef(value.thread) &&
        (value.workspaceKey === undefined || key(value.workspaceKey)) &&
        (target === undefined || (workspaceRef(target) && (target.projectId == null || id(target.projectId)))) &&
        (value.anchor === undefined || (Number.isSafeInteger(value.anchor) && Number(value.anchor) >= 0))
      );
    case "page":
      return tabKey(value.workspaceKey) && value.workspaceKey.startsWith("job:") && !!pageOf(value.page);
    case "chats":
      return key(value.workspaceKey);
    case "utility":
      return utilities.some((u) => u === value.utility);
    case "overview":
      return true;
    default:
      return false;
  }
}

export type Place = { workspaceKey: WorkspaceKey; thread?: ThreadRef; page?: Page };
const KEY = "docket.oneDocket.places.v2";
const LIMIT = 64;
function clean(raw: unknown): Place | null {
  if (!record(raw) || !key(raw.workspaceKey)) return null;
  const spot: Place = { workspaceKey: raw.workspaceKey };
  if (threadRef(raw.thread)) spot.thread = { host: raw.thread.host, sessionId: raw.thread.sessionId };
  if (raw.workspaceKey.startsWith("job:") && raw.page) spot.page = pageOf(raw.page);
  return spot;
}

function windows(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (record(raw) && raw.version === 2 && record(raw.windows)) return raw.windows;
  } catch {
    /* Memory still works without profile storage. */
  }
  return {};
}

/** Native placeVisits owns Back and Forward. This index only remembers ordinary entry. */
export function createPlaces(windowId = returnWindow()) {
  try {
    localStorage.removeItem("docket.oneDocket.places.v1");
  } catch {
    /* Storage may be blocked. */
  }
  const all = windows();
  const saved = all[windowId] ?? Object.values(all).at(-1);
  const map = new Map<WorkspaceKey, Place>();
  if (Array.isArray(saved))
    for (const raw of saved.slice(-LIMIT)) {
      const place = clean(raw);
      if (place) map.set(place.workspaceKey, place);
    }
  function save() {
    const others = Object.entries(windows()).filter(([key]) => key !== windowId).slice(-7);
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: 2, windows: { ...Object.fromEntries(others), [windowId]: [...map.values()] } }));
    } catch {
      /* Keep the in-memory index. */
    }
  }
  return {
    get: (key: WorkspaceKey) => map.get(key),
    remember(place: Place) {
      const next = clean(place);
      if (!next) return;
      const key = next.workspaceKey;
      if (JSON.stringify(map.get(key)) === JSON.stringify(next)) return;
      map.delete(key);
      map.set(key, next);
      if (map.size > LIMIT) map.delete(map.keys().next().value!);
      save();
    },
    move(moves: ReadonlyMap<WorkspaceKey, WorkspaceKey>) {
      const next = moveSavedState(map, moves);
      if (next === map) return;
      map.clear();
      for (const [workspaceKey, place] of next) map.set(workspaceKey, { ...place, workspaceKey });
      save();
    },
    forget(key: WorkspaceKey) {
      if (map.delete(key)) save();
    },
  };
}
