import type { ViewPlace } from "../../lib/placeVisits";
import type { CodeKey, MemberRef, WorkspaceKey, WorkspaceTab } from "../identity";

export type { WorkspaceKey };
export type TabKey = WorkspaceTab["key"];
export type ThreadRef = { host: string; sessionId: string };
/** Native membership for activity and exact result checks. Never a tab address. */
export type WorkspaceRef = MemberRef;
export type ProjectRef = MemberRef & { projectId: string };
export type NativeTarget = MemberRef & { projectId?: string | null };
export type Page = Omit<ViewPlace, "workspaceId"> & { at?: string };
export const utilities = ["settings", "search", "inbox", "outbox", "notes", "computers", "masters", "servers", "today", "projects", "review"] as const;
export type Utility = (typeof utilities)[number];
export type Route = { version: 2 } & (
  | { kind: "workspace"; workspaceKey: TabKey; projectId?: string; repoKey?: CodeKey }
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
const NEEDS_JSON_ESCAPE = /["\\\u0000-\u001f]/;
const pairKey = (a: string, b: string) =>
  NEEDS_JSON_ESCAPE.test(a) || NEEDS_JSON_ESCAPE.test(b) ? JSON.stringify([a, b]) : `["${a}","${b}"]`;
export const refKey = (w: WorkspaceRef) => pairKey(w.host, w.workspaceId);
export const threadKey = (t: ThreadRef) => pairKey(t.host, t.sessionId);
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
      return tabKey(value.workspaceKey) && (value.projectId === undefined || id(value.projectId)) &&
        (value.repoKey === undefined || (value.workspaceKey.startsWith("job:") && value.projectId === undefined &&
          tabKey(value.repoKey) && value.repoKey.startsWith("code:")));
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
