import { mergeWorkspaceLayout, parseWorkspaceLayout, type WorkspaceLayout } from "@shared/workspaceLayout";
import type { WorkspaceLayoutPush } from "@shared/contract-workspaceLayout";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import type { WorkspaceKey } from "../../identity";
import { carryLinkedChoices, resolveWindowKeys, snapshot, type KeyMoves } from "./snapshot";

export type { LayoutSnapshot } from "./snapshot";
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
  let moves: KeyMoves = new Map();
  let { view, entries } = snapshot(record, moves, follow);
  const listeners = new Set<() => void>();
  let send: (() => void) | undefined;

  function update(next: WorkspaceLayout, following = follow, remap = false) {
    if (next === record && follow === following && !remap) return;
    record = next;
    follow = following;
    ({ view, entries } = snapshot(record, moves, follow));
    for (const listener of listeners) listener();
  }

  function edit(change: WorkspaceLayout) {
    if (follow) return;
    const next = mergeWorkspaceLayout(record, parseWorkspaceLayout(change, true));
    if (next === record) return;
    update(next);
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
    let closed = false;
    let ready = false;
    let generation = 0;
    function clear() {
      generation++;
      ready = false;
      update({}, true);
    }
    function take(answer: Answer) {
      if (closed) return;
      const incoming = parseWorkspaceLayout(answer.workspaceLayout);
      update(answer.follow ? incoming : mergeWorkspaceLayout(record, incoming), answer.follow);
    }
    send = () => {
      if (!ready || follow || !link.connected) return;
      const sent = generation;
      // Withhold the entire order until every temporary key has a wire ID.
      const workspaceLayout = parseWorkspaceLayout(record);
      if (!workspaceLayout.order && !workspaceLayout.workspaces) return;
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
        take(push);
        ready = true;
      }
    });
    const offOpen = link.onOpen(() => void exchange());
    if (link.connected) void exchange();
    return () => {
      closed = true;
      send = undefined;
      offOpen();
      offPush();
    };
  }

  return {
    start,
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    moveKeys(current: KeyMoves, wireHost?: (host: string) => string) {
      if (current.size === moves.size && [...current].every(([from, to]) => moves.get(from) === to)) return;
      const carried = carryLinkedChoices(record, moves, current, entries, stamp);
      moves = new Map(current);
      const next = resolveWindowKeys(carried, moves, wireHost);
      const changed = next !== record;
      update(next, follow, true);
      if (changed) send?.();
    },
    setOrder(keys: readonly WorkspaceKey[]) {
      const value = [...new Set(keys.map(key => moves.get(key) ?? key))];
      if (value.length === view.order.length && value.every((key, i) => view.order[i] === key)) return;
      edit({ order: { value, at: stamp(record.order) } });
    },
    star: (key: WorkspaceKey, page: string) => setStar(key, page, true),
    unstar: (key: WorkspaceKey, page: string) => setStar(key, page, false),
    hide: (key: WorkspaceKey) => setHidden(key, true),
    show: (key: WorkspaceKey) => setHidden(key, false),
  };
}

export const workspaceLayout = createWorkspaceLayoutStore();
