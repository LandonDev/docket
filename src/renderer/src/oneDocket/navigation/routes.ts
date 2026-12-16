import type { ViewPlace } from "../../lib/placeVisits";
import { returnWindow } from "../../lib/workReturn";

export type ThreadRef = { host: string; sessionId: string };
export type WorkspaceRef = { host: string; workspaceId: string };
export type ProjectRef = WorkspaceRef & { projectId: string };
export type WorkspaceKey = readonly [string, ...string[]];
export type NativeTarget = WorkspaceRef & { projectId?: string | null };
export type Page = Omit<ViewPlace, "workspaceId"> & { at?: string };
export const utilities = ["settings", "search", "inbox", "outbox", "notes", "computers", "masters", "today", "projects", "review"] as const;
export type Utility = (typeof utilities)[number];
export type Route = { version: 1; workspaceKey?: WorkspaceKey; projectKey?: readonly unknown[] } & (
  | { kind: "workspace"; target: NativeTarget }
  | { kind: "page"; target: WorkspaceRef; page: Page }
  | { kind: "thread"; thread: ThreadRef; anchor?: number; target?: NativeTarget }
  | { kind: "chats"; scope: "global" | "work"; target: null }
  | { kind: "chats"; scope: "workspace"; target: WorkspaceRef & { projectId: null } }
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

/** Only native object IDs cross into window memory, even if the caller passes an entire view. */
export function pageOf(value: unknown): Page | undefined {
  if (!record(value) || !id(value.view)) return;
  const page: Page = { view: value.view };
  for (const key of ["task", "project", "event", "person", "mail", "chat", "message", "at"] as const) {
    if (id(value[key])) page[key] = value[key];
  }
  return page;
}

export function validRoute(value: unknown): value is Route {
  if (!record(value) || value.version !== 1) return false;
  const target = value.target;
  const native = workspaceRef(target) && (!("projectId" in target) || target.projectId === null || id(target.projectId));
  switch (value.kind) {
    case "workspace":
      return native;
    case "thread":
      return (
        threadRef(value.thread) &&
        (target === undefined || native) &&
        (value.anchor === undefined || (Number.isSafeInteger(value.anchor) && Number(value.anchor) >= 0))
      );
    case "page":
      return native && !!pageOf(value.page);
    case "chats":
      return value.scope === "workspace"
        ? native && "projectId" in target && target.projectId === null
        : (value.scope === "work" || value.scope === "global") && target === null;
    case "utility":
      return utilities.some((u) => u === value.utility);
    case "overview":
      return true;
    default:
      return false;
  }
}

export type Place = WorkspaceRef & {
  empty?: true;
  sector?: string | null;
  page?: Page;
  projectId?: string;
  threadId?: string;
  tabId?: string;
  paneId?: string;
  tabs?: string[];
};
const KEY = "docket.oneDocket.places.v1";
const LIMIT = 64;
function clean(raw: unknown): Place | null {
  if (!record(raw) || !workspaceRef(raw)) return null;
  const spot: Place = { host: raw.host, workspaceId: raw.workspaceId };
  for (const key of ["threadId", "projectId", "paneId", "tabId"] as const) {
    if (id(raw[key])) spot[key] = raw[key];
  }
  if (Array.isArray(raw.tabs)) spot.tabs = raw.tabs.filter(id).slice(-LIMIT);
  if (raw.empty === true) spot.empty = true;
  if (raw.sector === null || id(raw.sector)) spot.sector = raw.sector;
  if (raw.page) spot.page = pageOf(raw.page);
  return spot;
}

function windows(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (record(raw) && raw.version === 1 && record(raw.windows)) return raw.windows;
  } catch {
    /* Memory still works without profile storage. */
  }
  return {};
}

/** Native placeVisits owns Back and Forward. This index only remembers ordinary entry. */
export function createPlaces(windowId = returnWindow()) {
  const all = windows();
  const saved = all[windowId] ?? Object.values(all).at(-1);
  const map = new Map<string, Place>();
  if (Array.isArray(saved))
    for (const raw of saved.slice(-LIMIT)) {
      const place = clean(raw);
      if (place) map.set(refKey(place), place);
    }
  function save() {
    const others = Object.entries(windows())
      .filter(([key]) => key !== windowId)
      .slice(-7);
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: 1, windows: { ...Object.fromEntries(others), [windowId]: [...map.values()] } }));
    } catch {
      /* Keep the in-memory index. */
    }
  }
  return {
    get: (w: WorkspaceRef) => map.get(refKey(w)),
    remember(place: Place) {
      const next = clean(place);
      if (!next) return;
      const key = refKey(next);
      if (JSON.stringify(map.get(key)) === JSON.stringify(next)) return;
      map.delete(key);
      map.set(key, next);
      if (map.size > LIMIT) map.delete(map.keys().next().value!);
      save();
    },
    forget(w: WorkspaceRef) {
      if (map.delete(refKey(w))) save();
    },
  };
}
