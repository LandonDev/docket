import type { WorkspaceLayout } from "@shared/workspaceLayout";
import { isWindowKey, mergeWorkspaceLayout, parseWorkspaceLayout, type PlaceFold } from "@shared/workspaceLayoutMerge";
import type { WorkspaceLayoutPush } from "@shared/contract-workspaceLayout";
import type { EnvLink } from "../../../lib/connection/link";
import { moveSchemeKeys } from "../../../lib/workspaceScheme";
import { registry } from "../../../lib/connection/registry";
import type { WorkspaceKey } from "../../identity";
import { takeStars } from "../pages/legacy";
import { reconcileLinks, rememberLinks, resolveWindowKeys, snapshot, type KeyMoves, type Look } from "./snapshot";

export type { LayoutSnapshot, Look, Side } from "./snapshot";
type Answer = Omit<WorkspaceLayoutPush, "push">;
type Link = Pick<EnvLink, "connected" | "request" | "onPush" | "onOpen">;
// The host persists choices. A window cache would outlive a revoked grant.
export function createWorkspaceLayoutStore() {
  try {
    localStorage.removeItem("docket.workspaceLayout.v1");
  } catch {
    // Storage can be disabled.
  }
  let record: WorkspaceLayout = {};
  let follow = false;
  let seed: WorkspaceLayout | undefined;
  let identityReady = false;
  let moves: KeyMoves = new Map();
  const held = new Map<WorkspaceKey, { places?: readonly string[]; folds?: Readonly<Record<string, PlaceFold>> }>();
  let { view, entries } = snapshot(record, moves, true);
  const listeners = new Set<() => void>();
  let send: (() => void) | undefined;

  function update(next: WorkspaceLayout, { following = follow, confirmed = view.confirmed, remap = false } = {}) {
    if (next === record && follow === following && confirmed === view.confirmed && !remap) return;
    record = next;
    follow = following;
    ({ view, entries } = snapshot(record, moves, !confirmed || follow, confirmed, held));
    for (const listener of listeners) listener();
  }

  function edit(change: WorkspaceLayout) {
    if (follow) return;
    const next = mergeWorkspaceLayout(record, parseWorkspaceLayout(change, true));
    if (next === record) return;
    update(identityReady ? rememberLinks(next, moves, stamp) : next);
    send?.();
  }
  function stamp(previous?: { at: number }) {
    return Math.max(Date.now(), (previous?.at ?? 0) + 1);
  }
  function setHidden(key: WorkspaceKey, value: boolean) {
    key = moves.get(key) ?? key;
    const old = entries.get(key)?.hidden;
    if (view.hidden.has(key) === value) return;
    edit({ workspaces: { [key]: { hidden: { value, at: stamp(old) } } } });
  }
  function setStar(key: WorkspaceKey, page: string, value: boolean) {
    key = moves.get(key) ?? key;
    const old = entries.get(key)?.favorites?.[page];
    if (old?.value === value) return;
    edit({ workspaces: { [key]: { favorites: { [page]: { value, at: stamp(old) } } } } });
  }

  function start(link: Link = registry.primary()) {
    if (send) return () => {};
    // The frame starts before the lazy Pages slot. Take its old stars before the first host answer.
    if ("environmentId" in link && link.environmentId === "local" && !view.confirmed) seed ??= takeStars();
    let closed = false;
    let ready = false;
    let generation = 0;
    let firstRecord = true;
    function clear() {
      generation++;
      ready = false;
      firstRecord = true;
      seed = undefined;
      update({}, { following: true, confirmed: false });
    }
    function take(answer: Answer) {
      if (closed) return;
      const incoming = parseWorkspaceLayout(answer.workspaceLayout);
      // The cache is read-only until confirmation. Recompute from the
      // host's current copy before publishing any recovered choices.
      const replace = answer.follow || follow;
      const current = replace ? incoming : mergeWorkspaceLayout(record, incoming);
      // Import only on the first writable answer. A follower drops the seed.
      const merged = seed && !answer.follow ? mergeWorkspaceLayout(current, seed) : current;
      seed = undefined;
      const next = (firstRecord || replace) && identityReady ? reconcileLinks(merged, moves, stamp) : merged;
      update(next, { following: answer.follow, confirmed: true, remap: firstRecord });
      firstRecord = false;
      return next !== current;
    }
    send = () => {
      if (!ready || follow || !link.connected) return;
      const sent = generation;
      // Withhold the entire order until every temporary key has a wire ID.
      const workspaceLayout = parseWorkspaceLayout(record);
      if (!workspaceLayout.order && !workspaceLayout.workspaces && !workspaceLayout.notices) return;
      void link.request<Answer>("workspaceLayout.set", { workspaceLayout }).then(answer => {
        if (sent === generation) take(answer);
      }).catch(error => {
        if (!closed && sent === generation && /forbidden/.test(String(error))) clear();
      });
    };
    async function exchange() {
      const opened = ++generation;
      ready = false;
      try {
        const answer = await link.request<Answer>("workspaceLayout.get", {});
        if (closed || opened !== generation) return;
        take(answer);
        ready = true;
        if (mergeWorkspaceLayout(answer.workspaceLayout, record) !== answer.workspaceLayout) send?.();
      } catch (error) {
        if (!closed && opened === generation && /forbidden/.test(String(error))) clear();
        // Offline or older host. Exchange again at the next open.
      }
    }
    const offPush = link.onPush(push => {
      if (push.push === "workspaceLayout.clear") clear();
      if (push.push === "workspaceLayout") {
        const changed = take(push);
        ready = true;
        if (changed) send?.();
      }
    });
    const offOpen = link.onOpen(() => void exchange());
    if (link.connected) void exchange();
    return () => {
      closed = true;
      send = undefined;
      offOpen();
      offPush();
      update(record, { confirmed: false });
    };
  }

  return {
    start,
    seed(stars: WorkspaceLayout) {
      if (!view.confirmed) seed = stars;
    },
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    moveKeys(current: KeyMoves, wireHost?: (host: string) => string, visible: Iterable<WorkspaceKey> = []) {
      // Identity omits standalone copies from its moves. Mark them here
      // so a missing computer cannot look like an explicit unlink.
      const known = new Map(current);
      for (const key of [...visible, ...current.values()]) {
        if (key.startsWith("code:") && key.includes(":", 5) && !known.has(key)) known.set(key, key);
      }
      moveSchemeKeys(known);
      if (identityReady && known.size === moves.size && [...known].every(([from, to]) => moves.get(from) === to)) return;
      const carried = reconcileLinks(record, known, stamp, moves);
      identityReady = true;
      moves = known;
      const next = rememberLinks(resolveWindowKeys(carried, moves, wireHost), moves, stamp);
      const changed = next !== record;
      update(next, { remap: true });
      if (changed) send?.();
    },
    importLooks(looks: ReadonlyMap<WorkspaceKey, Look>) {
      if (!view.confirmed || follow || !looks.size) return;
      const workspaces: NonNullable<WorkspaceLayout["workspaces"]> = {};
      for (const [key, { color, mascot }] of looks) {
        const target = moves.get(key) ?? key;
        const old = entries.get(target);
        // Older than any user edit, even when two windows import offline.
        if (color != null && !old?.color) (workspaces[target] ??= {}).color = { value: color, at: 1 };
        if (mascot != null && !old?.mascot) (workspaces[target] ??= {}).mascot = { value: mascot, at: 1 };
      }
      if (Object.keys(workspaces).length) edit({ workspaces });
    },
    setLook(key: WorkspaceKey, { color, mascot }: Look) {
      if (!view.confirmed || follow) return;
      key = moves.get(key) ?? key;
      const old = entries.get(key);
      edit({ workspaces: { [key]: {
        color: color === undefined || color === old?.color?.value ? undefined : { value: color, at: stamp(old?.color) },
        mascot: mascot === undefined || mascot === old?.mascot?.value ? undefined : { value: mascot, at: stamp(old?.mascot) },
      } } });
    },
    setOrder(keys: readonly WorkspaceKey[]) {
      const value = [...new Set(keys.map(key => moves.get(key) ?? key))];
      if (value.length === view.order.length && value.every((key, i) => view.order[i] === key)) return;
      edit({ order: { value, at: stamp(record.order) } });
    },
    /** A tab's side column: the order of its places, or how each is folded. Saved with the workspace where this
     *  window may save; a follower, and a key no other computer knows yet, keep the choice until the window closes. */
    setSide(tab: WorkspaceKey, change: { places?: readonly WorkspaceKey[]; folds?: Readonly<Record<string, PlaceFold>> }) {
      const wire = (key: string) => moves.get(key as WorkspaceKey) ?? key;
      const key = wire(tab) as WorkspaceKey;
      const places = change.places?.map(wire);
      const folds = change.folds && Object.fromEntries(Object.entries(change.folds).map(([place, fold]) => [wire(place), fold]));
      // What this window may not save stays here, and only that: a follower's whole choice, an order that names a
      // place no other computer knows yet, and that one place's fold. The folds of the linked places are saved.
      const local = follow || isWindowKey(key);
      const stays = (place: string) => local || isWindowKey(place);
      const before = held.get(key);
      const keptOrder = places ? (local || places.some(isWindowKey) ? places : undefined) : before?.places;
      const keptFolds = folds ? Object.fromEntries(Object.entries(folds).filter(([place]) => stays(place))) : before?.folds;
      const holding = { ...(keptOrder ? { places: keptOrder } : {}), ...(keptFolds && Object.keys(keptFolds).length ? { folds: keptFolds } : {}) };
      if (Object.keys(holding).length) held.set(key, holding);
      else held.delete(key);
      const old = entries.get(key);
      const sentFolds = folds && !local ? Object.fromEntries(Object.entries(folds).filter(([place]) => !stays(place))) : undefined;
      const sentOrder = places && !keptOrder ? places : undefined;
      const was = record;
      if (sentOrder || sentFolds) edit({ workspaces: { [key]: {
        places: sentOrder && { value: sentOrder, at: stamp(old?.places) },
        folds: sentFolds && { value: sentFolds, at: stamp(old?.folds) },
      } } });
      // A held choice changes no record: the list still has to hear it.
      if (record === was) update(record, { remap: true });
    },
    /** He closed a limit line: his other computers hide it while it shows the same. */
    closeNotice(notice: string, shown: string) {
      const old = record.notices?.[notice];
      if (old?.value !== shown) edit({ notices: { [notice]: { value: shown, at: stamp(old) } } });
    },
    star: (key: WorkspaceKey, page: string) => setStar(key, page, true),
    unstar: (key: WorkspaceKey, page: string) => setStar(key, page, false),
    hide: (key: WorkspaceKey) => setHidden(key, true),
    show: (key: WorkspaceKey) => setHidden(key, false),
  };
}

export const workspaceLayout = createWorkspaceLayoutStore();
