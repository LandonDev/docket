import { useMemo, useSyncExternalStore } from "react";
import type { HostKind, HostKinds } from "@server/shared/computerKind";
import { mayAskToWatch, shownKind } from "@server/shared/video/watchRule";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { previewContext } from "./computerSessions";
import { platformOf } from "./hostPlatform";
import { linkMay } from "./linkMayCore";

/**
 * Whose whole screen Screens lists (docs/agents/live-video.md "A whole screen"; the plan's "Who is in the list"), by
 * the watch rule's own function, so the list and the box agree on every viewer and kind. Overview's Show screen asks
 * the same rule (`screenMachine`). The Windows VM and what agents drive are not computers here: lib/computers.ts
 * `screenRows` adds them.
 */

/** The platforms whose whole screen a picture shows: a Mac's and a PC's. */
const SCREEN_PLATFORMS: ReadonlySet<string> = new Set(["darwin", "win32"]);

/** Who this window is when it watches: the giver's window, one of his own computers', or a given one's. */
export type WindowViewer = "giver" | "own" | "given";

/** This window's viewer by its key's caps on the box: `give` is the giver, `own` an own computer, any other key given. */
export const windowViewer = (caps: readonly string[]): WindowViewer => (caps.includes("give") ? "giver" : caps.includes("own") ? "own" : "given");

export interface ScreenHost {
  id: string;
  platform?: string | null;
  /** its kind on the box's binding, as the box's hello says it (`kinds`); absent when the box names none */
  kind?: HostKind | null;
  /** this window's own computer */
  own?: boolean;
  /** this window's key may `video.open` on its lane */
  mayOpen: boolean;
}

export interface ScreenMachinesInput {
  /** every computer this window holds, in the order the list wants them */
  hosts: readonly ScreenHost[];
  /** this window's key's caps on the box (`windowViewer`) */
  caps: readonly string[];
  /** a desktop, not the browser's /ui: only a desktop draws a picture */
  desktop: boolean;
  /** an `own` window may ask for the giver's screen: the giver judges that itself (`giverJudges`), and its refusal is the stage's plate */
  turnedOn?: boolean;
}

/**
 * The computers whose screen this window lists, as their ids in the order given: a Mac or a PC, never this window's
 * own, of a kind the watch rule lets this window ask for (given, managed and unknown never), on a lane its key may
 * `video.open` on, and only on a desktop. Offline and asleep ones stay: he sees they exist and why there is no picture.
 */
export function screenMachines(input: ScreenMachinesInput): string[] {
  if (!input.desktop) return [];
  const viewer = windowViewer(input.caps);
  const facts = { turnedOn: input.turnedOn === true };
  return input.hosts
    .filter((h) => !h.own && h.mayOpen && SCREEN_PLATFORMS.has(h.platform ?? "") && !!h.kind && mayAskToWatch(viewer, shownKind(h.kind), facts))
    .map((h) => h.id);
}

/** The box's word on kinds and this window's caps: the first link whose hello names `kinds`. */
function boxHello(): { kinds: HostKinds; caps: readonly string[] } {
  for (const e of registry.environmentsSnapshot()) {
    const hello = registry.statusOf(e.id).lastHello;
    if (hello?.kinds) return { kinds: hello.kinds, caps: hello.caps };
  }
  return { kinds: {}, caps: [] };
}

/**
 * Whether the giver judges an `own` window's ask itself: its lane's hello names `watch.own` (shared/capabilities.ts
 * WATCH_OWN_FEATURE). This window cannot know before it asks whether he turned it on there, so an `own` window lists
 * the giver whenever it judges, and a giver that has not turned it on refuses with `off` (the stage's plate). An older
 * giver is never listed, as the box never asks it.
 */
export function giverJudges(hosts: readonly { id: string; kind?: HostKind | null }[], features: (id: string) => readonly string[] | undefined): boolean {
  const giver = hosts.find((h) => h.kind === "giver");
  return !!giver && (features(giver.id) ?? []).includes("watch.own");
}

/** The rule's input as this window's registry says it now. */
export function screenMachinesNow(): ScreenMachinesInput {
  const { kinds, caps } = boxHello();
  const hosts = registry.environmentsSnapshot().map((e) => ({
      id: e.id,
      platform: platformOf(e.id) ?? null,
      kind: kinds[e.id]?.kind ?? null,
      own: e.id === LOCAL_ENVIRONMENT_ID,
      mayOpen: linkMay(e.id, "video.open"),
  }));
  return {
    hosts,
    caps,
    desktop: previewContext().desktop,
    turnedOn: giverJudges(hosts, (id) => registry.statusOf(id).lastHello?.features),
  };
}

/** Whether Screens lists this computer's whole screen now: Overview's Show screen asks it. */
export const screenMachine = (id: string): boolean => screenMachines(screenMachinesNow()).includes(id);

const subscribe = (fn: () => void) => registry.subscribe(fn);
const listedNow = (): string => screenMachines(screenMachinesNow()).join("\n");

/** The computers Screens lists, live: read again as any link, its hello or its caps move; the same array while they do not. */
export function useScreenMachines(): readonly string[] {
  const key = useSyncExternalStore(subscribe, listedNow);
  return useMemo(() => (key ? key.split("\n") : []), [key]);
}
