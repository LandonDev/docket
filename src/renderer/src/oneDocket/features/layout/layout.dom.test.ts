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
    clear: () => push({ push: "workspaceLayout.clear" }),
    publish(next: WorkspaceLayout, following = follow) {
      follow = following;
      record = next;
      push({ push: "workspaceLayout", workspaceLayout: next, follow });
    },
  };
}

beforeEach(() => { localStorage.clear(); });

it("waits for the host on a cold or offline start and forgets confirmation on clear and stop", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host();
  peer.disconnect();
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().confirmed).toBe(false);
  peer.reconnect();
  expect(store.getSnapshot().confirmed).toBe(false);
  await flush();
  expect(store.getSnapshot()).toMatchObject({ confirmed: true, follow: false });
  peer.clear();
  expect(store.getSnapshot().confirmed).toBe(false);
  peer.publish({}, true);
  expect(store.getSnapshot()).toMatchObject({ confirmed: true, follow: true });
  stop();
  expect(store.getSnapshot().confirmed).toBe(false);
});

it("keeps stars and order on the host across window restarts without leaving a local copy", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host();
  const stop = store.start(peer.link);
  await flush();
  const heard = vi.fn();
  const off = store.subscribe(heard);
  store.setOrder([job, wire, job]);
  store.unstar(job, "mail");
  store.star(job, "files");
  store.hide(wire);
  store.hide(wire);
  store.star(job, "files");
  expect(heard).toHaveBeenCalledTimes(4);
  off();
  stop();
  const saved = createWorkspaceLayoutStore();
  const close = saved.start(peer.link);
  await flush();
  expect(saved.getSnapshot().order).toEqual([job, wire]);
  expect(saved.getSnapshot().favorites(job, ["mail", "tasks"])).toEqual(["tasks", "files"]);
  expect(saved.getSnapshot().favorites(wire, ["changes"])).toEqual(["changes"]);
  expect(saved.getSnapshot().hidden.has(wire)).toBe(true);
  saved.show(wire);
  saved.unstar(job, "files");
  expect(saved.getSnapshot().hidden.size).toBe(0);
  expect(saved.getSnapshot().favorites(job, ["mail"])).toEqual([]);
  expect(localStorage.getItem("docket.workspaceLayout.v1")).toBeNull();
  close();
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
  peer.publish({ order: { at: 2, value: [wire] } });
  expect(store.getSnapshot().order).toEqual([wire]);
  expect(peer.request).not.toHaveBeenCalled();
  store.hide(job);
  expect(peer.read().workspaces?.[job].hidden?.value).toBe(true);
  stop();
});

it("holds window keys until hello, then resolves link, unlink and relink from live identity", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host();
  const stop = store.start(peer.link);
  await flush();
  store.setOrder([solo, job]);
  store.star(solo, "files");
  store.hide(solo);
  store.star("job:web:x", "mail");
  expect(peer.request).toHaveBeenCalledTimes(1);
  store.moveKeys(new Map([[solo, wire], ["job:web:x", "job:env:x"]]));
  expect(peer.read().order?.value).toEqual([wire, job]);
  expect(peer.read().workspaces?.[wire].favorites?.files.value).toBe(true);
  expect(JSON.stringify(peer.request.mock.calls)).not.toMatch(/:local:|:web:/);
  const at = peer.read().order?.at;
  for (const target of [linked, wire, "code:wl_2"] as const) {
    store.moveKeys(target === wire ? new Map() : new Map([[wire, target]]));
    const view = store.getSnapshot();
    expect(view.order).toEqual([target, job]);
    expect([...view.hidden]).toEqual([target]);
    expect(view.favorites(target)).toEqual(["files"]);
    if (target !== linked) expect(view.favorites(linked)).toEqual([]);
    expect(peer.read().order?.at).toBe(at);
  }
  stop();
});

it("folds duplicates, ignores stale redirects and keeps new choices ahead of a skewed stamp", async () => {
  const at = Date.now() + 10_000;
  const peer = host({
    order: { value: [wire, job, linked], at },
    workspaces: {
      [wire]: { hidden: { at, value: true }, favorites: { files: { at, value: true } }, movedTo: { at, value: "code:wl_dead" } },
      [linked]: { favorites: { changes: { at: at - 1, value: true } } },
    },
  } as WorkspaceLayout);
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map([[wire, linked]]));
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().order).toEqual([linked, job]);
  expect(store.getSnapshot().favorites(linked)).toEqual(["changes", "files"]);
  store.show(linked);
  store.unstar(linked, "files");
  expect(peer.read().workspaces?.[linked].hidden).toEqual({ at: at + 1, value: false });
  expect(store.getSnapshot().favorites(linked)).toEqual(["changes"]);
  stop();
});

it("clears the window on loss of access even with an earlier write still in flight", async () => {
  localStorage.setItem("docket.workspaceLayout.v1", "old");
  const store = createWorkspaceLayoutStore();
  const peer = host({ order: { at: 1, value: [job] } });
  const stop = store.start(peer.link);
  await flush();
  store.hide(job);
  peer.clear();
  await flush();
  expect(store.getSnapshot().order).toEqual([]);
  expect(store.getSnapshot().hidden.size).toBe(0);
  expect(store.getSnapshot().follow).toBe(true);
  expect(localStorage.getItem("docket.workspaceLayout.v1")).toBeNull();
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
  expect(peer.read().order?.value).toEqual([wire]);
  expect(peer.request).toHaveBeenCalledTimes(1);
  stop();
});

it("keeps the wire key when hello and the first link arrive together", () => {
  const store = createWorkspaceLayoutStore();
  store.setOrder([solo, job]);
  store.star(solo, "changes");
  store.hide(solo);
  store.moveKeys(new Map([[solo, linked], [wire, linked]]), () => "pc");
  expect(store.getSnapshot().order).toEqual([linked, job]);
  store.moveKeys(new Map([[solo, wire]]), () => "pc");
  expect(store.getSnapshot().order).toEqual([wire, job]);
  expect(store.getSnapshot().favorites(wire)).toEqual(["changes"]);
  expect([...store.getSnapshot().hidden]).toEqual([wire]);
});

it.each(["unlink", "relink"])("keeps edits made on the link through %s and a window restart", async action => {
  const peer = host();
  const store = createWorkspaceLayoutStore();
  const stop = store.start(peer.link);
  await flush();
  store.moveKeys(new Map([[wire, linked]]));
  store.setOrder([job, linked, "chats"]);
  store.hide(linked);
  store.star(linked, "changes");
  store.unstar(linked, "files");
  await flush();
  const original = peer.read().workspaces?.[linked];
  const target = action === "unlink" ? wire : "code:wl_2";
  const moves = target === wire ? new Map() : new Map([[wire, target]]);
  store.moveKeys(moves, undefined, [target]);
  await flush();
  expect(peer.read().workspaces?.[wire]).toEqual(original);
  expect(store.getSnapshot().order).toEqual([job, target, "chats"]);
  expect(store.getSnapshot().favorites(target, ["files"])).toEqual(["changes"]);
  expect(store.getSnapshot().hidden.has(target)).toBe(true);
  stop();
  const saved = createWorkspaceLayoutStore();
  saved.moveKeys(moves, undefined, [target]);
  const close = saved.start(peer.link);
  await flush();
  expect(saved.getSnapshot().order).toEqual([job, target, "chats"]);
  expect(saved.getSnapshot().favorites(target, ["files"])).toEqual(["changes"]);
  expect(saved.getSnapshot().hidden.has(target)).toBe(true);
  close();
});

it("keeps the remaining group and resolves each field against the new group on a split", async () => {
  const other = "code:box:w";
  const next = "code:wl_2";
  const peer = host({ workspaces: {
    [next]: { hidden: { value: false, at: Date.now() + 10_000 }, favorites: { files: { value: true, at: 1 } } },
  } });
  const store = createWorkspaceLayoutStore();
  const stop = store.start(peer.link);
  await flush();
  store.moveKeys(new Map([[wire, linked], [other, linked]]));
  store.setOrder([linked, job]);
  store.hide(linked);
  store.unstar(linked, "files");
  store.moveKeys(new Map([[wire, next], [other, linked]]));
  await flush();
  expect(store.getSnapshot().order).toEqual([linked, next, job]);
  expect([...store.getSnapshot().hidden]).toEqual([linked]);
  expect(store.getSnapshot().favorites(next, ["files"])).toEqual([]);
  stop();
});

it("retains linked edits when the only known copy unlinks before hello", () => {
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map([[solo, linked]]));
  store.star(linked, "files");
  store.setOrder([linked, job]);
  store.moveKeys(new Map(), undefined, [solo]);
  expect(store.getSnapshot().order).toEqual([solo, job]);
  store.moveKeys(new Map([[solo, wire]]));
  expect(store.getSnapshot().order).toEqual([wire, job]);
  expect(store.getSnapshot().favorites(wire)).toEqual(["files"]);
});

it.each(["identity first", "record first"])("recovers a link removed with no window open, %s", async sequence => {
  const peer = host();
  const original = createWorkspaceLayoutStore();
  original.moveKeys(new Map([[solo, linked], [wire, linked]]), () => "pc");
  const stop = original.start(peer.link);
  await flush();
  original.setOrder([job, linked, "chats"]);
  original.star(linked, "files");
  original.unstar(linked, "changes");
  original.hide(linked);
  await flush();
  stop();
  expect(peer.read().links?.[wire]?.value).toBe(linked);
  expect(JSON.stringify(peer.read())).not.toContain("code:local:");
  const fresh = createWorkspaceLayoutStore();
  if (sequence === "identity first") fresh.moveKeys(new Map(), undefined, [wire]);
  const close = fresh.start(peer.link);
  await flush();
  if (sequence === "record first") fresh.moveKeys(new Map(), undefined, [wire]);
  await flush();
  expect(fresh.getSnapshot().order).toEqual([job, wire, "chats"]);
  expect(fresh.getSnapshot().favorites(wire, ["changes"])).toEqual(["files"]);
  expect(fresh.getSnapshot().hidden.has(wire)).toBe(true);
  expect(peer.read().links?.[wire]?.value).toBeNull();
  expect(peer.read().workspaces?.[wire]).toEqual(peer.read().workspaces?.[linked]);
  close();
});

it("carries an order-only link on a cold relink and leaves a still-linked group alone", async () => {
  const peer = host();
  const original = createWorkspaceLayoutStore();
  const stop = original.start(peer.link);
  await flush();
  original.moveKeys(new Map([[wire, linked]]));
  original.setOrder([linked, job]);
  await flush();
  stop();
  peer.request.mockClear();
  const unchanged = createWorkspaceLayoutStore();
  unchanged.moveKeys(new Map([[wire, linked]]));
  const close = unchanged.start(peer.link);
  await flush();
  expect(peer.request).toHaveBeenCalledTimes(1);
  close();
  const fresh = createWorkspaceLayoutStore();
  fresh.moveKeys(new Map([[wire, "code:wl_new"]]));
  const off = fresh.start(peer.link);
  await flush();
  expect(fresh.getSnapshot().order).toEqual(["code:wl_new", job]);
  expect(peer.read().order?.value).toEqual([wire, job]);
  off();
});

it("shows a recovered cached link locally and publishes the current choices only after confirmation", async () => {
  const at = Date.now() - 100;
  const saved = {
    order: { at, value: [linked, job] },
    links: { [wire]: { at, value: linked } },
    workspaces: { [linked]: { hidden: { at: at + 1, value: true } } },
  };
  const peer = host(saved, true);
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map(), undefined, [wire]);
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().order).toEqual([wire, job]);
  expect(store.getSnapshot().hidden.has(wire)).toBe(true);
  expect(peer.request).toHaveBeenCalledTimes(1);
  peer.publish({ ...saved, workspaces: { [linked]: { hidden: { at: at + 2, value: false } } } }, false);
  await flush();
  expect(peer.request).toHaveBeenCalledTimes(2);
  expect(peer.read().order?.value).toEqual([wire, job]);
  expect(peer.read().workspaces?.[wire].hidden).toEqual({ at: at + 2, value: false });
  expect(store.getSnapshot().hidden.size).toBe(0);
  stop();
});

it("retains a missing copy's hint and order until the window sees it unlinked", async () => {
  const at = Date.now();
  const saved = {
    order: { at, value: [job, linked] },
    links: { [wire]: { at, value: linked } },
    workspaces: { [linked]: { favorites: { files: { at, value: true } } } },
  };
  const peer = host(saved);
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map(), undefined, [job]);
  const stop = store.start(peer.link);
  await flush();
  expect(peer.request).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot().order).toEqual([job, linked]);
  store.moveKeys(new Map([[solo, linked], [wire, linked]]), () => "pc");
  store.moveKeys(new Map(), undefined, [job]);
  store.hide(job);
  await flush();
  expect(peer.read().links).toEqual(saved.links);
  expect(peer.read().order).toEqual(saved.order);
  expect(peer.read().workspaces?.[wire]).toBeUndefined();
  store.moveKeys(new Map(), undefined, [job, wire]);
  await flush();
  expect(peer.read().links?.[wire].value).toBeNull();
  expect(peer.read().order?.value).toEqual([job, wire]);
  expect(store.getSnapshot().favorites(wire)).toEqual(["files"]);
  stop();
});

it("does not count a vanished window alias as a second missing copy", () => {
  const store = createWorkspaceLayoutStore();
  store.moveKeys(new Map([[solo, linked], [wire, linked]]), () => "pc");
  store.setOrder([linked, job]);
  store.moveKeys(new Map(), undefined, [wire]);
  expect(store.getSnapshot().order).toEqual([wire, job]);
});

it("imports stars when the frame starts the local store before Pages loads", async () => {
  vi.resetModules();
  localStorage.setItem("docket.workspaceLayout.v1", JSON.stringify({
    follow: false, workspaceLayout: { workspaces: { [job]: { favorites: { mail: { at: 1, value: true } } } } },
  }));
  const { workspaceLayout: store } = await import("./index");
  const peer = host();
  const stop = store.start(Object.assign(peer.link as object, { environmentId: "local" }) as never);
  await flush();
  expect(store.getSnapshot().favorites(job)).toEqual(["mail"]);
  expect(peer.read().workspaces?.[job].favorites?.mail.value).toBe(true);
  stop();
});

it("carries looks once, keeps a peer edit and a reset, and follows a link across restarts", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host();
  const legacy = new Map([[wire, { color: 3, mascot: "ghost" }]] as const);
  store.importLooks(legacy);
  store.setLook(job, { color: 2 });
  expect(store.getSnapshot().look?.(job)).toEqual({});
  const stop = store.start(peer.link);
  await flush();
  store.importLooks(legacy);
  store.moveKeys(new Map([[wire, linked]]));
  expect(store.getSnapshot().look?.(linked)).toEqual({ color: 3, mascot: "ghost", classic: true });
  store.setLook(linked, { color: null });
  store.importLooks(legacy);
  await flush();
  stop();
  const next = createWorkspaceLayoutStore();
  next.start(peer.link);
  next.moveKeys(new Map([[wire, linked]]));
  await flush();
  expect(next.getSnapshot().look?.(linked)).toEqual({ color: null, mascot: "ghost" });
  next.setLook(linked, { mascot: "cat" });
  await flush();
  expect(peer.read().workspaces?.[linked]?.color?.value).toBeNull();
  peer.publish(peer.read(), true);
  const count = peer.request.mock.calls.length;
  next.setLook(linked, { color: "#abcdef" });
  next.importLooks(new Map([[job, { color: 4 }]]));
  expect(peer.request).toHaveBeenCalledTimes(count);
  expect(next.getSnapshot().look?.(linked)).toEqual({ color: null, mascot: "cat" });
});

it("sends a closed limit line to the host and shows one closed on another computer", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host();
  store.start(peer.link);
  await flush();
  expect(store.getSnapshot().closed).toBeUndefined();
  store.closeNotice("limit:claude:personal", '[false,5,"t1"]');
  expect(store.getSnapshot().closed).toEqual({ "limit:claude:personal": '[false,5,"t1"]' });
  await flush();
  expect(peer.read().notices?.["limit:claude:personal"]?.value).toBe('[false,5,"t1"]');
  const sets = peer.request.mock.calls.filter(([method]) => method === "workspaceLayout.set").length;
  store.closeNotice("limit:claude:personal", '[false,5,"t1"]');
  await flush();
  expect(peer.request.mock.calls.filter(([method]) => method === "workspaceLayout.set")).toHaveLength(sets);
  peer.publish(mergeWorkspaceLayout(peer.read(), { notices: { "limit:codex:work": { at: Date.now() + 5, value: '[true,null,"t2"]' } } }));
  expect(store.getSnapshot().closed).toEqual({ "limit:claude:personal": '[false,5,"t1"]', "limit:codex:work": '[true,null,"t2"]' });
});

it("keeps a close to this window on a computer that follows the layout", async () => {
  const store = createWorkspaceLayoutStore();
  const peer = host({}, true);
  store.start(peer.link);
  await flush();
  store.closeNotice("limit:claude:personal", "x");
  await flush();
  expect(store.getSnapshot().closed).toBeUndefined();
  expect(peer.read().notices).toBeUndefined();
});

it("saves a tab's side column on the host, reads it back after a restart and answers a place under its link", async () => {
  const peer = host();
  const store = createWorkspaceLayoutStore();
  const stop = store.start(peer.link);
  await flush();
  expect(store.getSnapshot().side?.(job)).toEqual({ order: [], folds: {} });
  store.setSide(job, { places: [wire, job] });
  store.setSide(job, { folds: { [wire]: "running" } });
  await flush();
  expect(peer.read().workspaces?.[job]).toMatchObject({ places: { value: [wire, job] }, folds: { value: { [wire]: "running" } } });
  // One choice leaves the other as it was.
  store.setSide(job, { folds: { [wire]: "closed", [job]: "open" } });
  await flush();
  expect(store.getSnapshot().side?.(job)).toEqual({ order: [wire, job], folds: { [wire]: "closed", [job]: "open" } });
  stop();
  // A new window holds nothing of its own: the host's record is the memory.
  const next = createWorkspaceLayoutStore();
  next.start(peer.link);
  await flush();
  expect(next.getSnapshot().side?.(job)).toEqual({ order: [wire, job], folds: { [wire]: "closed", [job]: "open" } });
  // The repo joins a link: its saved fold and its slot answer under the link's key.
  next.moveKeys(new Map([[wire, linked]]));
  expect(next.getSnapshot().side?.(job)).toEqual({ order: [linked, job], folds: { [linked]: "closed", [job]: "open" } });
});

it("keeps a side column choice in the window where it may not save: a follower, and a key no other computer knows", async () => {
  const peer = host({}, true);
  const store = createWorkspaceLayoutStore();
  store.start(peer.link);
  await flush();
  expect(store.getSnapshot().follow).toBe(true);
  const heard = vi.fn();
  store.subscribe(heard);
  store.setSide(job, { folds: { [wire]: "closed" } });
  expect(heard).toHaveBeenCalled();
  expect(store.getSnapshot().side?.(job)).toEqual({ order: [], folds: { [wire]: "closed" } });
  expect(peer.request.mock.calls.some(([method]) => method === "workspaceLayout.set")).toBe(false);
  // A place this window made a key for has no name elsewhere yet: the choice stays here and nothing is sent.
  const own = createWorkspaceLayoutStore();
  const writer = host();
  own.start(writer.link);
  await flush();
  own.setSide(job, { places: [solo, job] });
  await flush();
  expect(own.getSnapshot().side?.(job).order).toEqual([solo, job]);
  expect(writer.read().workspaces?.[job]?.places).toBeUndefined();
});

it("saves the folds of the places it can name and holds only the one no other computer knows", async () => {
  const peer = host();
  const store = createWorkspaceLayoutStore();
  store.start(peer.link);
  await flush();
  store.setSide(job, { folds: { [wire]: "closed", [solo]: "running", [job]: "open" } });
  await flush();
  // One unsaved place does not keep the others from the host.
  expect(peer.read().workspaces?.[job]?.folds?.value).toEqual({ [wire]: "closed", [job]: "open" });
  expect(store.getSnapshot().side?.(job).folds).toEqual({ [wire]: "closed", [job]: "open", [solo]: "running" });
  // The next change keeps the held one unless it names it again.
  store.setSide(job, { folds: { [wire]: "open", [solo]: "running" } });
  await flush();
  expect(peer.read().workspaces?.[job]?.folds?.value).toEqual({ [wire]: "open" });
  expect(store.getSnapshot().side?.(job).folds).toEqual({ [wire]: "open", [solo]: "running" });
  store.setSide(job, { folds: { [wire]: "open" } });
  expect(store.getSnapshot().side?.(job).folds).toEqual({ [wire]: "open" });
});
