import { useSyncExternalStore } from "react";
import { CHATS_KEY, WORK_CHATS_KEY } from "@shared/workspaceKey";
import { isWindowKey } from "@shared/workspaceLayoutMerge";
import type { AwayPlaceAnswer, AwayPlaceRow } from "@shared/contract-away";
import { projectStore } from "../stores/project";
import type { EnvLink } from "./connection/link";
import { registry } from "./connection/registry";
import { WORK_CHATS, workspaceByPath, workspaceStore } from "./tcserver/workspaces";
import { workSwitch } from "./workSwitch";
import { layoutWords } from "./layoutWords";

/**
 * The workspaces Away can name, and the one in front (chrome/AwayRow.tsx, the menus, Settings → Away). A
 * workspace's key is the name a host knows it by (src/shared/workspaceKey.ts), and its label is the name of the
 * workspace THAT KEY names: a repo linked to a job is the job, so the words say what a press sets. A layout that
 * knows its workspaces' keys says them (`showAwayPlaces`); else they are what each computer answers for its own
 * workspaces (`away.get` with `places`), since only a host reads the links, with Chats and Work Chats by their own
 * keys. A workspace with no key (its computer has not answered, or runs the older build, or the window knows it
 * only by its own name for this computer) has no switch: nothing is set by a guess.
 */
export interface AwaySpace {
  key: string;
  label: string;
}

/** The workspace in front; `key` null while it has none. */
export interface AwayPlace {
  key: string | null;
  label: string;
}

interface Places {
  front: AwayPlace;
  spaces: readonly AwaySpace[];
}

const NOWHERE: AwayPlace = { key: null, label: "" };
const CHATS: AwaySpace = { key: CHATS_KEY, label: "Chats" };
const workChats = (): AwaySpace => ({ key: WORK_CHATS_KEY, label: layoutWords().chats });

let shown: Places | null = null;
let rail: Places = { front: NOWHERE, spaces: [] };
/** What each computer last answered for its own workspaces, by computer. */
const answered = new Map<string, readonly AwayPlaceRow[]>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let watching: (() => void) | null = null;

const usable = (key: string | null | undefined): string | null => (key && !isWindowKey(key) ? key : null);
const samePlace = (a: AwayPlace, b: AwayPlace): boolean => a.key === b.key && a.label === b.label;
const sameSpaces = (a: readonly AwaySpace[], b: readonly AwaySpace[]): boolean => a.length === b.length && a.every((space, i) => space.key === b[i].key && space.label === b[i].label);

function notify(): void {
  for (const listener of listeners) listener();
}

async function ask(link: EnvLink): Promise<void> {
  const id = link.environmentId;
  if (asking.has(id) || !link.connected) return;
  asking.add(id);
  try {
    const { places } = await link.request<AwayPlaceAnswer>("away.get", { places: true });
    // A computer one release behind answers none: its workspaces have no switch here.
    answered.set(id, (places ?? []).filter((place) => usable(place.key)));
  } catch {
    answered.set(id, []);
  } finally {
    asking.delete(id);
  }
  read();
}

/** The rail's place and the workspaces every answering computer named, read from the stores. */
function read(): void {
  const spaces: AwaySpace[] = [];
  const seen = new Set<string>();
  const add = (space: AwaySpace): void => {
    if (seen.has(space.key)) return;
    seen.add(space.key);
    spaces.push(space);
  };
  for (const places of answered.values()) for (const place of places) add({ key: place.key, label: place.name });
  add(CHATS);
  if (workSwitch.anyOn()) add(workChats());
  const cwd = projectStore.getState().projectCwd;
  let front: AwayPlace;
  if (cwd === WORK_CHATS) front = workChats();
  else if (cwd === "~") front = CHATS;
  else {
    const row = workspaceByPath(workspaceStore.getSnapshot().workspaces, cwd);
    const place = row && answered.get(row.environmentId)?.find((p) => p.workspaceId === row.id);
    // The workspace the key names, never the folder selected: a repo linked to a job reads as the job.
    front = place ? { key: place.key, label: place.name } : row ? { key: null, label: row.name } : NOWHERE;
  }
  if (samePlace(rail.front, front) && sameSpaces(rail.spaces, spaces)) return;
  rail = { front: samePlace(rail.front, front) ? rail.front : front, spaces: sameSpaces(rail.spaces, spaces) ? rail.spaces : spaces };
  if (!shown) notify();
}

/**
 * Follow the rail's place and each computer's workspaces for the window's life; idempotent. A link made or
 * removed moves a key and a workspace added or removed changes the list, so each computer's `work.links` and
 * `workspaces` pushes ask it again.
 */
export function watchAwayPlace(): void {
  if (watching) return;
  const links = new Map<string, () => void>();
  const offProject = projectStore.subscribe((state, before) => state.projectCwd !== before.projectCwd && read());
  const offCatalog = workspaceStore.subscribe(() => read());
  const offWork = workSwitch.subscribe(() => read());
  const offLink = registry.onLink((link, event) => {
    links.get(link.environmentId)?.();
    links.delete(link.environmentId);
    if (event !== "added") {
      answered.delete(link.environmentId);
      read();
      return;
    }
    const offOpen = link.onOpen(() => void ask(link));
    const offPush = link.onPush((push) => (push.push === "work.links" || push.push === "workspaces") && void ask(link));
    links.set(link.environmentId, () => {
      offOpen();
      offPush();
    });
    if (link.connected) void ask(link);
  });
  watching = () => {
    offProject();
    offCatalog();
    offWork();
    offLink();
    for (const off of links.values()) off();
  };
  read();
}

/** A layout names its workspaces by the keys it knows them by, and the one in front; null gives the word back to the rail. */
export function showAwayPlaces(places: { front: AwayPlace | null; spaces: readonly AwaySpace[] } | null): void {
  if (!places) {
    if (!shown) return;
    shown = null;
    notify();
    return;
  }
  const front = places.front ? { key: usable(places.front.key), label: places.front.label } : NOWHERE;
  const spaces = places.spaces.filter((space) => usable(space.key));
  if (shown && samePlace(shown.front, front) && sameSpaces(shown.spaces, spaces)) return;
  shown = { front: shown && samePlace(shown.front, front) ? shown.front : front, spaces: shown && sameSpaces(shown.spaces, spaces) ? shown.spaces : spaces };
  notify();
}

/** The workspace in front, read now (the menus, a command). */
export const awayPlace = (): AwayPlace => (shown ?? rail).front;

/** Every workspace the window can name, read now: the only keys it sends. */
export const awaySpaces = (): readonly AwaySpace[] => (shown ?? rail).spaces;

export function onAwayPlace(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAwayPlace(): AwayPlace {
  return useSyncExternalStore(onAwayPlace, awayPlace, awayPlace);
}

export function useAwaySpaces(): readonly AwaySpace[] {
  return useSyncExternalStore(onAwayPlace, awaySpaces, awaySpaces);
}

/** Tests: forget the places, the answers and the watch. */
export function resetAwayPlaceForTest(): void {
  watching?.();
  watching = null;
  shown = null;
  rail = { front: NOWHERE, spaces: [] };
  answered.clear();
  asking.clear();
}
