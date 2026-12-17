// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { mergeWorkspaceLayout, type WorkspaceLayout } from "@shared/workspaceLayout";
import { createWorkspaceLayoutStore } from "./index";

const job = "job:a";
const solo = "code:local:w";
const wire = "code:pc:w";
const linked = "code:wl_1";
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function host(initial: WorkspaceLayout = {}, follow = false) {
  let record = initial;
  let open: () => void;
  let push: (frame: unknown) => void;
  const request = vi.fn(async (method: string, params: { workspaceLayout?: WorkspaceLayout }) => {
    if (method === "workspaceLayout.set") record = mergeWorkspaceLayout(record, params.workspaceLayout!);
    return { workspaceLayout: record, follow };
  });
  const link = {
    connected: true, request,
    onOpen(fn: typeof open) { open = fn; return () => {}; },
    onPush(fn: typeof push) { push = fn; return () => {}; },
  };
  return {
    link: link as never, request,
    disconnect() { link.connected = false; },
    reconnect() { link.connected = true; open(); },
    read: () => record,
    publish(next: WorkspaceLayout) {
      record = next;
      push({ push: "workspaceLayout", workspaceLayout: next, follow });
    },
  };
}

beforeEach(() => { localStorage.clear(); });

it("keeps order, default removals, per-job stars and hidden tabs over a restart without waiting", () => {
  const store = createWorkspaceLayoutStore();
  const heard = vi.fn();
  const off = store.subscribe(heard);
  store.setOrder([job, solo, job]);
  store.unstar(job, "mail");
  store.star(job, "files");
  store.hide(solo);
  store.hide(solo);
  store.star(job, "files");
  expect(heard).toHaveBeenCalledTimes(4);
  off();
  const saved = createWorkspaceLayoutStore();
  expect(saved.getSnapshot().order).toEqual([job, solo]);
  expect(saved.getSnapshot().favorites(job, ["mail", "tasks"])).toEqual(["tasks", "files"]);
  expect(saved.getSnapshot().favorites(solo, ["changes"])).toEqual(["changes"]);
  expect(saved.getSnapshot().hidden.has(solo)).toBe(true);
  saved.show(solo);
  saved.unstar(job, "files");
  expect(createWorkspaceLayoutStore().getSnapshot().hidden.size).toBe(0);
  expect(saved.getSnapshot().favorites(job, ["mail"])).toEqual([]);
});

it("exchanges at open, merges offline changes and does not echo host pushes", async () => {
  const peer = host({ order: { at: 1, value: [job] } });
  const store = createWorkspaceLayoutStore();
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().order).toEqual([job]);
  peer.disconnect();
  store.star(job, "files");
  expect(peer.request).toHaveBeenCalledTimes(1);
  peer.reconnect();
  await flush();
  expect(peer.read().workspaces?.[job].favorites?.files.value).toBe(true);
  peer.request.mockClear();
  peer.publish({ order: { at: 2, value: [solo] } });
  expect(store.getSnapshot().order).toEqual([solo]);
  expect(peer.request).not.toHaveBeenCalled();
  store.hide(job);
  expect(peer.read().workspaces?.[job].hidden?.value).toBe(true);
  stop();
});

it("moves through hello and linking, folds duplicates, and honors edits from a computer with the old key", async () => {
  const store = createWorkspaceLayoutStore();
  store.setOrder([solo, job, linked]);
  store.star(solo, "files");
  store.star(linked, "changes");
  store.hide(solo);
  store.moveKeys(new Map([[solo, wire]]));
  store.moveKeys(new Map([[wire, linked]]));
  const peer = host();
  const stop = store.start(peer.link);
  await flush();
  const saved = createWorkspaceLayoutStore().getSnapshot();
  expect(saved.order).toEqual([linked, job]);
  expect(saved.hidden.has(linked)).toBe(true);
  expect(saved.hidden.has(solo)).toBe(false);
  expect([...saved.favorites(linked)].sort()).toEqual(["changes", "files"]);
  const at = Date.now() + 1_000;
  peer.publish({ workspaces: { [solo]: { hidden: { at, value: false }, favorites: { files: { at, value: false } } } } });
  expect(store.getSnapshot().favorites(linked)).toEqual(["changes"]);
  expect(store.getSnapshot().hidden.size).toBe(0);
  store.hide(linked);
  store.star(linked, "files");
  expect(store.getSnapshot().hidden.has(linked)).toBe(true);
  expect(store.getSnapshot().favorites(linked)).toContain("files");
  stop();
});

it("moves a key first seen in a host reply and sends the move once", async () => {
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map([[wire, linked]]));
  const peer = host({ order: { value: [wire], at: 50 } });
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().order).toEqual([linked]);
  expect(peer.read().workspaces?.[wire].movedTo?.value).toBe(linked);
  expect(peer.read().order?.at).toBe(50);
  expect(peer.request).toHaveBeenCalledTimes(2);
  stop();
});

it("a follower discards cached edits, follows pushes, and sends no changes", async () => {
  const store = createWorkspaceLayoutStore();
  store.setOrder([solo]);
  const peer = host({ order: { at: 1, value: [job] } }, true);
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().follow).toBe(true);
  expect(store.getSnapshot().order).toEqual([job]);
  store.star(job, "tasks");
  store.hide(job);
  store.setOrder([]);
  expect(store.getSnapshot().favorites(job)).toEqual([]);
  expect(store.getSnapshot().hidden.size).toBe(0);
  peer.publish({ order: { at: 2, value: [linked] } });
  expect(store.getSnapshot().order).toEqual([linked]);
  expect(peer.request).toHaveBeenCalledTimes(1);
  stop();
});

it("a follower resolves a link for display without sending or caching a new move", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host({ order: { at: 10, value: [wire] } }, true);
  const stop = store.start(peer.link);
  await flush();
  store.moveKeys(new Map([[wire, linked]]));
  const saved = store.getSnapshot();
  expect(saved.order).toEqual([linked]);
  store.moveKeys(new Map([[wire, linked]]));
  expect(store.getSnapshot()).toBe(saved);
  expect(createWorkspaceLayoutStore().getSnapshot().order).toEqual([wire]);
  expect(peer.request).toHaveBeenCalledTimes(1);
  stop();
});

it("does not restamp a move in response to stale identity snapshots", () => {
  const store = createWorkspaceLayoutStore();
  store.setOrder([solo]);
  store.moveKeys(new Map([[solo, linked]]));
  const saved = store.getSnapshot();
  store.moveKeys(new Map([[solo, wire]]));
  store.moveKeys(new Map([[solo, "code:wl_other"]]));
  expect(store.getSnapshot()).toBe(saved);
  expect(saved.order).toEqual([linked]);
});

it("takes another window's saved choices while offline and detaches on stop", () => {
  const peer = host();
  peer.disconnect();
  const store = createWorkspaceLayoutStore();
  const stop = store.start(peer.link);
  const other = createWorkspaceLayoutStore();
  function announce() {
    const key = "docket.workspaceLayout.v1";
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: localStorage.getItem(key) }));
  }
  other.star(job, "tasks");
  announce();
  expect(store.getSnapshot().favorites(job)).toEqual(["tasks"]);
  stop();
  other.hide(job);
  announce();
  expect(store.getSnapshot().hidden.size).toBe(0);
});
