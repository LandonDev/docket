import { useMemo, useLayoutEffect, useRef } from "react";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { leafIds } from "../../../lib/layout";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import { sessionDisplayTitle } from "../../../lib/session";
import { asHarness, sessionStore, useSessionShells } from "../../../lib/tcserver/store";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { useWorkHosts } from "../../../lib/workSwitch";
import { useWorkspaceTabs } from "../../../stores/workspace";
import { hostOf } from "../../navigation/native";
import { record, threadKey } from "../../navigation/routes";
import { readSnapshot } from "../../ports/features";
import type { CatalogSnapshot, FramePorts, ThreadRef } from "../../ports";
import { scopeIndex, type Scope } from "./scopes";

export type Chat = {
  id: string;
  key: string;
  ref: ThreadRef;
  scope: Scope;
  environmentId: string;
  computer: string;
  offline: boolean;
  title: string;
  meta?: SessionMeta;
};

export type FooterPorts = Pick<FramePorts, "navigate" | "openThread"> & {
  current?: ThreadRef;
  catalog?: CatalogSnapshot;
};

// Frame recreates its ports on every navigation step. Keep the controls stable
// between route commits, but always call the latest navigation handlers.
export function useFooterPorts(ports: FramePorts): FooterPorts {
  const latest = useRef(ports);
  useLayoutEffect(() => {
    latest.current = ports;
  }, [ports]);
  const catalog = readSnapshot(ports.catalog);
  const route = ports.getRoute();
  const current = route.kind === "thread" ? route.thread : undefined;
  const host = current?.host;
  const sessionId = current?.sessionId;
  return useMemo<FooterPorts>(
    () => ({
      current: host && sessionId ? { host, sessionId } : undefined,
      catalog,
      navigate: (...args) => latest.current.navigate(...args),
      openThread: (...args) => latest.current.openThread(...args),
    }),
    [host, sessionId, catalog],
  );
}

export function useChatScope({ current, catalog }: FooterPorts) {
  const native = useWorkspaceCatalog();
  const statuses = useEnvironmentStatuses();
  const index = useMemo(() => {
    const computers = new Map<string, string>();
    const names = new Map<string, string>();
    for (const entry of catalog?.hosts ?? []) {
      if (record(entry) && typeof entry.environmentId === "string" && typeof entry.host === "string") {
        computers.set(entry.environmentId, entry.host);
        if (typeof entry.name === "string" && entry.name) names.set(entry.host, entry.name);
      }
    }
    const host = (env: string) => hostOf(env, statuses.get(env), computers.get(env) ?? null);
    const name = (id: string, env = id) => names.get(id) ?? registry.environment(env)?.name ?? id;
    return { host, name, ...scopeIndex(native.workspaces, native.projects, host, catalog) };
  }, [native, statuses, catalog]);
  return { ...index, current, statuses };
}

/** A split can hold more than one chat. Read its leaves, never its editor or dock drafts.
 * Only the open picker needs the full list of retained threads. */
export function useChats(ports: FooterPorts, searching: boolean) {
  const { scopeOf, host, name, current, statuses } = useChatScope(ports);
  const tabs = useWorkspaceTabs((s) => s.tabs);
  const work = useWorkHosts();
  const shells = useSessionShells();
  const openIds = useMemo(() => [...new Set(tabs.flatMap((tab) => leafIds(tab.layout)))], [tabs]);
  const keep = useMemo(() => {
    const ids = new Set(openIds);
    return (meta: SessionMeta) => searching || ids.has(meta.id);
  }, [openIds, searching]);
  const history = useSessionMetasWhere(keep);
  const rows = useMemo(() => {
    const all = new Map<string, Chat>();
    function add(id: string, meta = sessionStore.metaOf(id)) {
      const row = meta ?? sessionStore.get(id);
      if (!row || row.archived || sessionStore.isProvisional(id)) return;
      const env = row.environmentId;
      const status = statuses.get(env);
      if (status?.transport === "unauthorized" || (row.scope === "work" && !work.has(env))) return;
      const owner = scopeOf(row);
      if (!owner) return;
      const ref = { host: host(env), sessionId: id };
      const title = meta ? sessionDisplayTitle(meta.title, asHarness(meta.provider)) : sessionStore.get(id)?.draftTitle;
      all.set(id, {
        id,
        ref,
        key: threadKey(ref),
        scope: owner,
        environmentId: env,
        title: title || "New chat",
        meta: meta ?? undefined,
        computer: name(ref.host, env),
        offline: status?.transport !== "open",
      });
    }
    for (const id of openIds) add(id);
    const open = Array.from(all.values());
    for (const meta of history) if (!all.has(meta.id)) add(meta.id, meta);
    return { all, open };
  }, [scopeOf, host, name, work, statuses, shells, history, openIds]);
  const active = current && rows.all.get(current.sessionId);
  return { ...rows, active };
}

const storageKey = "docket.oneDocket.closedChats.v1";
export function readClosed(): Set<string> {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string"));
  } catch {
    /* A window can run without storage. */
  }
  return new Set();
}

export function saveClosed(closed: Set<string>) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(Array.from(closed).slice(-1000)));
  } catch {
    /* Keep this window's in-memory choice. */
  }
}

/** Keep the left edge still while the selection fits. Fill back from the
 * active title when it crosses the right edge, never showing a partial tab. */
export function fitTabs(widths: number[], first: number, active: number, space: number) {
  let start = Math.min(first, active);
  let end = start;
  let used = 0;
  while (end < widths.length && used + widths[end]! <= space) used += widths[end++]!;
  if (end <= active) {
    start = active;
    end = active + 1;
    used = widths[active]!;
  }
  if (end === widths.length || start === active) {
    while (start > 0 && used + widths[start - 1]! <= space) used += widths[--start]!;
    while (end < widths.length && used + widths[end]! <= space) used += widths[end++]!;
  }
  return { start, end };
}
