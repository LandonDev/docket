import { useSyncExternalStore } from "react";
import { CHATS_KEY, WORK_CHATS_KEY } from "@shared/workspaceKey";
import { isWindowKey } from "@shared/workspaceLayoutMerge";
import type { AwayPlaceAnswer } from "@shared/contract-away";
import { projectStore } from "../stores/project";
import type { EnvLink } from "./connection/link";
import { registry } from "./connection/registry";
import { WORK_CHATS, workspaceByPath, workspaceStore } from "./tcserver/workspaces";

/**
 * The workspace in front: the one Away's control acts on (chrome/AwayRow.tsx, the menus, Settings → Away). Its
 * key is the name a host knows it by (src/shared/workspaceKey.ts). A layout that knows its workspaces' keys says
 * which is in front (`showAwayPlace`); else the place selected in the rail is: Chats and Work chats by their own
 * keys, a workspace by the key its own computer answers (`away.get` with `workspaceId`), since a repo linked to
 * a job is the job's and only a host reads the links. No key (the computer has not answered, or the window knows
 * it only by its own name for this computer) holds the control: nothing is set by a guess.
 */
export interface AwayPlace {
  key: string | null;
  label: string;
}

const NOWHERE: AwayPlace = { key: null, label: "" };

let shown: AwayPlace | null = null;
let railPlace: AwayPlace = NOWHERE;
/** Each workspace's key as its computer last answered, by computer and row. */
const answered = new Map<string, string | null>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let watching: (() => void) | null = null;

const usable = (key: string | null | undefined): string | null => (key && !isWindowKey(key) ? key : null);
const same = (a: AwayPlace, b: AwayPlace): boolean => a.key === b.key && a.label === b.label;
const rowId = (environmentId: string, workspaceId: string): string => JSON.stringify([environmentId, workspaceId]);

function notify(): void {
  for (const listener of listeners) listener();
}

async function ask(link: EnvLink, workspaceId: string): Promise<void> {
  const id = rowId(link.environmentId, workspaceId);
  if (asking.has(id) || !link.connected) return;
  asking.add(id);
  try {
    const { key } = await link.request<AwayPlaceAnswer>("away.get", { workspaceId });
    // A computer one release behind answers no key: the control stays held for its workspaces.
    answered.set(id, usable(key));
  } catch {
    answered.set(id, null);
  } finally {
    asking.delete(id);
  }
  read(false);
}

/** The place selected in the rail, read from the stores; `fresh` asks its computer for the key again. */
function read(fresh: boolean): void {
  const cwd = projectStore.getState().projectCwd;
  let next: AwayPlace;
  if (cwd === WORK_CHATS) next = { key: WORK_CHATS_KEY, label: "Work chats" };
  else if (cwd === "~") next = { key: CHATS_KEY, label: "Chats" };
  else {
    const row = workspaceByPath(workspaceStore.getSnapshot().workspaces, cwd);
    if (!row) next = NOWHERE;
    else {
      const id = rowId(row.environmentId, row.id);
      if ((fresh || !answered.has(id)) && registry.holds(row.environmentId)) void ask(registry.linkOf(row.environmentId), row.id);
      next = { key: answered.get(id) ?? null, label: row.name };
    }
  }
  if (same(railPlace, next)) return;
  railPlace = next;
  if (!shown) notify();
}

/** Follow the rail's place for the window's life; idempotent. A link made or removed moves a key, so each computer's `work.links` push asks again. */
export function watchAwayPlace(): void {
  if (watching) return;
  const links = new Map<string, () => void>();
  const offProject = projectStore.subscribe((state, before) => state.projectCwd !== before.projectCwd && read(true));
  const offCatalog = workspaceStore.subscribe(() => read(false));
  const offLink = registry.onLink((link, event) => {
    links.get(link.environmentId)?.();
    links.delete(link.environmentId);
    if (event !== "added") return;
    const offOpen = link.onOpen(() => read(true));
    const offPush = link.onPush((push) => push.push === "work.links" && read(true));
    links.set(link.environmentId, () => {
      offOpen();
      offPush();
    });
    if (link.connected) read(true);
  });
  watching = () => {
    offProject();
    offCatalog();
    offLink();
    for (const off of links.values()) off();
  };
  read(true);
}

/** A layout names the workspace in front by the key it knows it by; null gives the word back to the rail's place. */
export function showAwayPlace(place: AwayPlace | null): void {
  const next = place && { key: usable(place.key), label: place.label };
  if (next && shown ? same(shown, next) : next === shown) return;
  shown = next;
  notify();
}

/** The workspace in front, read now (the menus, a command). */
export const awayPlace = (): AwayPlace => shown ?? railPlace;

export function onAwayPlace(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAwayPlace(): AwayPlace {
  return useSyncExternalStore(onAwayPlace, awayPlace, awayPlace);
}

/** Tests: forget the place, the answers and the watch. */
export function resetAwayPlaceForTest(): void {
  watching?.();
  watching = null;
  shown = null;
  railPlace = NOWHERE;
  answered.clear();
  asking.clear();
}
