import { useSyncExternalStore } from "react";
import { isWindowKey, mergeWorkspaceLayout, parseWorkspaceLayout, type WorkspaceLayout } from "@shared/workspaceLayout";
import type { WorkspaceLayoutPush } from "@shared/contract-workspaceLayout";
import type { EnvLink } from "./connection/link";
import { registry } from "./connection/registry";
import type { WorkspaceMeta } from "./tcserver/types";
import { workspacePolicy } from "./workspacePolicy";
import type { ColorScheme, ThemePreference } from "./appearance";

/**
 * Light or dark is a choice of each workspace, kept in the workspace layout
 * record by workspace key (src/shared/workspaceLayout.ts), newest wins on
 * every computer. With no choice a workspace is dark, Purdue's job light; a
 * place in no workspace is dark. Both layouts read it here: the key names
 * the workspace the same way One Docket's tabs do.
 */

/** A rule, not a saved choice: his own choice of the workspace wins. */
const LIGHT_BY_DEFAULT = "job:purdue";
export const defaultScheme = (key: string | null): ColorScheme => (key === LIGHT_BY_DEFAULT ? "light" : "dark");

type Answer = Omit<WorkspaceLayoutPush, "push">;
type Link = Pick<EnvLink, "connected" | "request" | "onPush" | "onOpen">;

/** The host's record, or null before its first answer. */
let record: WorkspaceLayout | null = null;
let follow = true;
/** The window's own host's wire id: what "local" and "web" are named in a key. */
let wire: string | null = null;
const listeners = new Set<() => void>();
const notify = (): void => {
  for (const listener of listeners) listener();
};

export function onWorkspaceSchemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The workspace's choice, its default where it has none, or undefined while the record is unread (the window keeps what it wears). */
export function workspaceChoice(key: string | null): ThemePreference | undefined {
  if (key === null) return defaultScheme(null);
  if (record === null) return undefined;
  return record.workspaces?.[key]?.scheme?.value ?? defaultScheme(key);
}

/** May this window change the workspace's choice: a key the record holds, on a computer that writes the layout. */
export const schemeEditable = (key: string | null): boolean =>
  key !== null && key.includes(":") && !isWindowKey(key) && record !== null && !follow;

let send: ((change: WorkspaceLayout) => void) | null = null;

export function setWorkspaceScheme(key: string, value: ThemePreference): void {
  if (!schemeEditable(key) || !record || !send) return;
  const old = record.workspaces?.[key]?.scheme;
  if (old?.value === value) return;
  const change: WorkspaceLayout = { workspaces: { [key]: { scheme: { value, at: Math.max(Date.now(), (old?.at ?? 0) + 1) } } } };
  record = mergeWorkspaceLayout(record, change);
  notify();
  send(change);
}

export function useWorkspaceScheme(key: string | null): { choice: ThemePreference | undefined; editable: boolean } {
  useSyncExternalStore(onWorkspaceSchemes, () => record);
  return { choice: workspaceChoice(key), editable: schemeEditable(key) };
}

/** A window id ("local", "web") as the record names its host. Null while unknown. */
function wireHost(env: string): string | null {
  if (env === "local" || env === "web") return wire;
  return env;
}

/** The key of the workspace a row belongs to: its job (a repo linked into one counts as the job's), else the repo's group. */
export function workspaceKeyOf(row: WorkspaceMeta): string | null {
  const job = row.kind === "work" ? row : workspacePolicy()?.job(row);
  if (job) {
    if (job.sector) return `job:${job.sector}`;
    const host = wireHost(job.environmentId);
    return host && `job:${host}:${job.id}`;
  }
  if (row.linkId) return `code:${row.linkId}`;
  const host = wireHost(row.environmentId);
  return host && `code:${host}:${row.id}`;
}

/** Read the record from the window's primary host and follow its pushes. Answers its stop. */
export function startWorkspaceSchemes(link: Link): () => void {
  let closed = false;
  let generation = 0;
  const take = (answer: Answer): void => {
    if (closed) return;
    const incoming = parseWorkspaceLayout(answer.workspaceLayout);
    const next = answer.follow || !record ? incoming : mergeWorkspaceLayout(record, incoming);
    if (next === record && follow === answer.follow) return;
    record = next;
    follow = answer.follow;
    notify();
  };
  // A computer that may not read the layout wears the defaults.
  const refused = (error: unknown): void => {
    if (closed || !/forbidden/.test(String(error))) return;
    record = {};
    follow = true;
    notify();
  };
  send = (change) => {
    if (!link.connected) return;
    const sent = generation;
    void link.request<Answer>("workspaceLayout.set", { workspaceLayout: change }).then(
      (answer) => sent === generation && take(answer),
      refused,
    );
  };
  async function exchange(): Promise<void> {
    const opened = ++generation;
    if (wire === null)
      void link.request<{ environmentId: string }>("remote.status", {}).then(
        (status) => {
          if (closed || wire === status.environmentId) return;
          wire = status.environmentId;
          notify();
        },
        () => {},
      );
    try {
      const answer = await link.request<Answer>("workspaceLayout.get", {});
      if (opened === generation) take(answer);
    } catch (error) {
      refused(error);
    }
  }
  const offPush = link.onPush((push) => {
    if (push.push === "workspaceLayout.clear" && !closed) {
      record = {};
      follow = true;
      notify();
    }
    if (push.push === "workspaceLayout") take(push);
  });
  const offOpen = link.onOpen(() => void exchange());
  if (link.connected) void exchange();
  return () => {
    closed = true;
    send = null;
    offOpen();
    offPush();
  };
}

/** Follow the primary host's record for the window's life. */
export function followWorkspaceSchemes(): () => void {
  let stop: (() => void) | undefined;
  const off = registry.onLink((link, event) => {
    if (link.environmentId !== registry.primaryEnvironmentId) return;
    stop?.();
    stop = event === "added" ? startWorkspaceSchemes(link) : undefined;
  });
  return () => {
    off();
    stop?.();
  };
}
