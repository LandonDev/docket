/**
 * The app's one prefetcher, bound to the session store and the socket
 * (`lib/hoverPrefetch` holds the policy). Tabs resolve to the sessions in
 * their layout so a hovered split pane warms every conversation in it.
 */
import { leafIds } from "./layout";
import { Prefetcher, bootWarmTabs, whenIdle } from "./hoverPrefetch";
import { registry } from "./connection";
import { sessionStore } from "./tcserver/store";
import { workspaceTabsStore } from "../stores/workspace";
import { whenDrawn } from "./perfMarks";

export const sessionPrefetch = new Prefetcher({
  load: (id, why = "prefetch") => sessionStore.ensureLoaded(id, why),
  isLoaded: (id) => sessionStore.get(id)?.loaded === true,
  connected: () => registry.links().some((link) => link.connected),
  onPress: (id) => sessionStore.pressOnScreen(id),
});

/** The sessions a workspace tab shows; none for a tab that is not open. */
export function tabSessionIds(tabId: string): string[] {
  const tab = workspaceTabsStore.getState().tabs.find((t) => t.id === tabId);
  return tab ? leafIds(tab.layout) : [];
}

/** How long the warm tabs wait for the shown ones' loads, then for their first rows, at most: an empty thread draws none. */
const BOOT_WARM_WAIT_MS = 10_000;
const BOOT_DRAW_WAIT_MS = 2_000;

/** How many neighboring threads to warm into the tail cache per active view. */
export const NEIGHBOR_WARM_COUNT = 2;

let neighborSeq = 0;

/** After `activeId` has drawn and the window is idle, warm up to `NEIGHBOR_WARM_COUNT`
 *  adjacent unseen threads into the local tail cache (no subscriptions, no live state). */
export function warmNeighborTails(activeId: string | null, orderedIds: readonly string[]): () => void {
  if (!activeId || orderedIds.length < 2) return () => {};
  const idx = orderedIds.indexOf(activeId);
  const picks: string[] = [];
  const push = (id: string | undefined) => {
    if (id && id !== activeId && !picks.includes(id) && picks.length < NEIGHBOR_WARM_COUNT) picks.push(id);
  };
  if (idx >= 0) {
    push(orderedIds[idx + 1]);
    push(orderedIds[idx - 1]);
  }
  for (const id of orderedIds) push(id);
  if (picks.length === 0) return () => {};
  const seq = ++neighborSeq;
  let cancelled = false;
  void whenDrawn([activeId], 1_000).then(() => {
    if (cancelled || seq !== neighborSeq) return;
    requestAnimationFrame(() => {
      if (cancelled || seq !== neighborSeq) return;
      requestAnimationFrame(() => {
        if (cancelled || seq !== neighborSeq) return;
        whenIdle(() => {
          if (cancelled || seq !== neighborSeq) return;
          void (async () => {
            for (const id of picks) {
              if (cancelled || seq !== neighborSeq) return;
              await sessionStore.warmTailCache(id);
            }
          })();
        });
      });
    });
  });
  return () => {
    cancelled = true;
  };
}

/** Boot: once the active tab's sessions are in and their rows drawn, warm
 *  the two most recently used tabs in an idle slice. Their host may still be
 *  connecting, so the wait is on the loads themselves (`whenLoaded`), then on
 *  the rows (`whenDrawn`): the warm tabs once asked beside the shown
 *  thread's first page, before the window was usable. */
export function warmRecentTabsAtBoot(): void {
  const { tabs, activeTabId, visits } = workspaceTabsStore.getState();
  const warm = bootWarmTabs(
    tabs.map((tab) => ({
      id: tab.id,
      sessionIds: leafIds(tab.layout),
      updatedAt: sessionStore.metaOf(tab.focusedId)?.updatedAt ?? 0,
    })),
    activeTabId,
    [...visits.back].reverse(),
  );
  if (warm.length === 0) return;
  void sessionStore
    .ready()
    .then(() => {
      const shown = tabSessionIds(activeTabId);
      for (const id of shown) void sessionStore.ensureLoaded(id, "boot").catch(() => undefined);
      return sessionStore.whenLoaded(shown, BOOT_WARM_WAIT_MS).then(() => whenDrawn(shown, BOOT_DRAW_WAIT_MS));
    })
    .then(() => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          whenIdle(() => {
            for (const tab of warm) for (const id of tab.sessionIds) sessionPrefetch.request(id);
          }),
        ),
      );
    });
}
