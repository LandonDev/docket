import { useSyncExternalStore } from "react";
import type { VideoWatcher, VideoWatchersAnswer } from "@server/shared/contract-video";
import type { EnvLink } from "./connection/link";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { isWebMode } from "./nativeWeb";
import { afterOpen } from "./tcserver/openPhase";

/**
 * Who watches this computer's windows from elsewhere now (docs/agents/live-video.md "The sign"): read from this
 * desktop's own socket with `video.watchers` and kept by its `video-watchers` push. A page in a browser (`/ui`) is
 * no desktop of the watched machine and reads nothing.
 */

let watchers: readonly VideoWatcher[] = [];
const listeners = new Set<() => void>();
let local: EnvLink | null = null;
let started = false;
/** each push moves it: a read that was out across one answers what is already old */
let pushes = 0;

function set(next: readonly VideoWatcher[]): void {
  watchers = next;
  for (const fn of listeners) fn();
}

async function read(link: EnvLink): Promise<void> {
  const at = pushes;
  try {
    const answer = await link.request<VideoWatchersAnswer>("video.watchers", {});
    if (link === local && at === pushes) set(answer.watchers);
  } catch {
    // an older host answers no such method: nobody is shown as watching
  }
}

function start(): void {
  if (started || isWebMode()) return;
  started = true;
  const attach = (link: EnvLink): void => {
    if (link.environmentId !== LOCAL_ENVIRONMENT_ID) return;
    local = link;
    link.onPush((push) => {
      if (push.push !== "video-watchers" || link !== local) return;
      pushes += 1;
      set(push.watchers);
    });
    // a closed socket says nothing of who watches: the row goes until the next one asks
    link.onClose(() => {
      if (link !== local) return;
      pushes += 1;
      set([]);
    });
    // the subscription dies with its socket: each new one asks again
    link.onOpen(() => afterOpen(link, () => read(link)));
    if (link.connected) void read(link);
  };
  registry.onLink((link, event) => {
    if (event === "added") attach(link);
    else if (link === local) {
      local = null;
      set([]);
    }
  });
  const now = registry.link(LOCAL_ENVIRONMENT_ID);
  if (now && !local) attach(now);
}

const subscribe = (fn: () => void): (() => void) => {
  start();
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Who watches this computer now, oldest first; empty when nobody does. */
export function useVideoWatchers(): readonly VideoWatcher[] {
  return useSyncExternalStore(subscribe, () => watchers, () => watchers);
}

/** His Stop on the watched computer: every stream of its windows to elsewhere ends. */
export function stopWatchers(): Promise<unknown> {
  return local?.request("video.watchers.stop", {}) ?? Promise.resolve(null);
}

/** For tests: forget what was read. */
export function resetVideoWatchers(next: readonly VideoWatcher[] = []): void {
  set(next);
}
