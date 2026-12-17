import { mergeWorkspaceLayout, parseWorkspaceLayout, type WorkspaceLayout } from "@shared/workspaceLayout";
import type { WorkspaceLayoutPush } from "@shared/contract-workspaceLayout";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import type { WorkspaceKey } from "../../identity";
import { savedMoves, snapshot, type KeyMoves } from "./snapshot";

export type { LayoutSnapshot } from "./snapshot";
type Answer = Omit<WorkspaceLayoutPush, "push">;
type Link = Pick<EnvLink, "connected" | "request" | "onPush" | "onOpen">;
const KEY = "docket.workspaceLayout.v1";

function read(raw: string | null): Answer {
  try {
    const value = JSON.parse(raw ?? "{}");
    return { workspaceLayout: parseWorkspaceLayout(value.workspaceLayout), follow: value.follow === true };
  } catch {
    return { workspaceLayout: {}, follow: false };
  }
}

function cached(): Answer {
  try {
    return read(localStorage.getItem(KEY));
  } catch {
    return read(null);
  }
}

export function createWorkspaceLayoutStore() {
  let { workspaceLayout: record, follow } = cached();
  let moves = savedMoves(record);
  let { view, entries } = snapshot(record, moves, follow);
  let identity: KeyMoves = new Map();
  const listeners = new Set<() => void>();
  let send: (() => void) | undefined;

  // Save only moves that affect a choice. A later incoming record might be
  // the first to mention a key the linker already moved on this computer.
  function moved(base: WorkspaceLayout): WorkspaceLayout {
    if (!identity.size) return base;
    const keys = new Set(base.order?.value);
    for (const [key, row] of Object.entries(base.workspaces ?? {})) {
      keys.add(key);
      if (row.movedTo) keys.add(row.movedTo.value);
    }
    const workspaces: NonNullable<WorkspaceLayout["workspaces"]> = {};
    for (const [from, to] of identity) {
      if (from === to || !keys.has(from)) continue;
      const old = base.workspaces?.[from]?.movedTo;
      // Advance from a wire host to a link only. Two windows with
      // different snapshots must never keep rewriting each other's move.
      if (old && (old.value.split(":").length === 2 || to.split(":").length > 2)) continue;
      workspaces[from] = { movedTo: { value: to, at: stamp(old) } };
    }
    return mergeWorkspaceLayout(base, { workspaces });
  }

  function update(base: WorkspaceLayout, following = follow, local = false) {
    const changedPolicy = following !== follow;
    follow = following;
    const next = moved(base);
    if (!changedPolicy && next === record && !follow) return;
    // A follower can resolve a new link here but never publishes that move.
    const resolved = savedMoves(next);
    if (follow && !changedPolicy && resolved.size === moves.size &&
        [...resolved].every(([from, to]) => moves.get(from) === to) &&
        (base === record || JSON.stringify(base) === JSON.stringify(record))) return;
    record = follow ? base : next;
    moves = resolved;
    ({ view, entries } = snapshot(record, moves, follow));
    try {
      localStorage.setItem(KEY, JSON.stringify({ workspaceLayout: record, follow }));
    } catch {
      // The host still keeps the choice if storage is unavailable.
    }
    for (const listener of listeners) listener();
    if (!follow && (local || next !== base)) send?.();
  }

  function edit(change: WorkspaceLayout) {
    if (!follow) update(mergeWorkspaceLayout(record, parseWorkspaceLayout(change)), false, true);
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
    function take(answer: Answer) {
      if (closed) return;
      const incoming = parseWorkspaceLayout(answer.workspaceLayout);
      update(answer.follow ? incoming : mergeWorkspaceLayout(record, incoming), answer.follow);
    }
    send = () => {
      if (!ready || follow || !link.connected) return;
      void link.request<Answer>("workspaceLayout.set", { workspaceLayout: record }).then(take).catch(() => {});
    };
    async function exchange() {
      ready = false;
      try {
        const answer = await link.request<Answer>("workspaceLayout.get", {});
        if (closed) return;
        take(answer);
        ready = true;
        if (mergeWorkspaceLayout(answer.workspaceLayout, record) !== answer.workspaceLayout) send?.();
      } catch {
        // Offline or older host. Exchange again at the next open.
      }
    }
    const offPush = link.onPush(push => {
      if (push.push === "workspaceLayout") take(push);
    });
    const offOpen = link.onOpen(() => void exchange());
    function storage(event: StorageEvent) {
      if (event.key === KEY && event.newValue && !follow) update(mergeWorkspaceLayout(record, read(event.newValue).workspaceLayout));
    }
    window.addEventListener("storage", storage);
    if (link.connected) void exchange();
    return () => {
      closed = true;
      send = undefined;
      offOpen();
      offPush();
      window.removeEventListener("storage", storage);
    };
  }

  return {
    start,
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    moveKeys(current: KeyMoves) {
      identity = current;
      update(record);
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
