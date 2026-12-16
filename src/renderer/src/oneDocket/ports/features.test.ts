import { expect, it, vi } from "vitest";
import { initial, isActivity, isCatalog, joinActivity, loadFeatures, readSnapshot, visibleThreads } from "./features";
import type { Features } from "./features";

const ref = { host: "box", sessionId: "one" };
const workspace = { host: "box", workspaceId: "job" };
const project = { ...workspace, projectId: "pr" };
const row = { ref, workspace, project, master: null, forecast: { minutes: 2 }, linkFrom: null };
const activity = { version: 1 as const, revision: 1, rows: [row], hosts: [] };
const catalog = {
  version: 1 as const,
  revision: null,
  hosts: [],
  links: [],
  aliases: [],
  workspaces: [
    {
      label: "Desk",
      copies: [workspace],
      key: ["job", "box", "job"] as const,
      repoKeys: [],
      projectKeys: [],
      job: workspace,
      state: "online",
    },
  ],
  projects: [{ key: ["projectLocal", "box", "pr"], copies: [project] }],
};
function provider(id: string, value: unknown) {
  const off = vi.fn();
  let push = () => {};
  const store = {
    dispose: vi.fn(),
    getSnapshot: vi.fn(() => value),
    subscribe: (notify: () => void) => {
      push = notify;
      return off;
    },
    setInterest: vi.fn(),
    set: vi.fn(),
    resolveTarget: vi.fn(),
  };
  const connect = vi.fn(() => store);
  const load = async () => ({ default: { version: 1, id, connect } });
  return { store, load, connect, off, update: () => push() };
}

it("connects each store alone, joins by host and project, fails closed and disconnects", async () => {
  const a = provider("activity", activity);
  const c = provider("catalog", catalog);
  let live: Features = initial();
  const close = loadFeatures({ "../features/activity/entry.ts": a.load, "../features/catalog/entry.ts": c.load }, (s) => {
    live = s;
  });
  await Promise.resolve();
  expect(live.activity).toBe(a.store);
  expect(live.catalog).toBe(c.store);
  expect(isActivity(activity)).toBe(true);
  expect(isCatalog(catalog)).toBe(true);
  expect(joinActivity(catalog, activity)[0]).toEqual({ row, project: catalog.projects[0], workspace: catalog.workspaces[0] });
  expect(joinActivity(catalog, { ...activity, rows: [{ ...row, workspace: { ...workspace, host: "mac" } }] })[0].workspace).toBeUndefined();
  a.store.getSnapshot.mockReturnValue({ ...activity, rows: [{}] });
  a.update();
  expect(live.activity).toBeNull();
  expect(live.catalog).toBe(c.store);
  a.store.getSnapshot.mockImplementationOnce(() => {
    throw Error("not ready");
  });
  expect(readSnapshot(a.store)).toBeUndefined();
  a.store.getSnapshot.mockReturnValue(activity);
  a.update();
  expect(live.activity).toBe(a.store);
  close();
  for (const p of [a, c]) {
    expect(p.store.dispose).toHaveBeenCalledTimes(1);
    expect(p.off).toHaveBeenCalledTimes(1);
  }
});

it("rejects foreign slots, unknown paths, failed loads and old versions, including late imports", async () => {
  const unknown = vi.fn();
  const slot = () => null;
  const publish = vi.fn();
  const close = loadFeatures(
    {
      "../features/search/entry.ts": async () => ({ default: { id: "search", version: 1, slots: { search: slot } } }),
      "../features/footer/entry.ts": async () => ({ default: { id: "footer", version: 1, slots: { search: slot } } }),
      "../features/pages/entry.ts": async () => ({ default: { id: "pages", version: 2, slots: { pages: slot } } }),
      "../features/overview/entry.ts": async () => {
        throw Error();
      },
      "../features/other/entry.ts": unknown,
    },
    publish,
  );
  await Promise.resolve();
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish.mock.calls[0][0].slots).toEqual({ search: slot });
  expect(unknown).not.toHaveBeenCalled();
  close();
  const late = provider("activity", activity);
  loadFeatures({ "../features/activity/entry.ts": late.load }, publish)();
  await Promise.resolve();
  expect(late.connect).not.toHaveBeenCalled();
});

it("unions visible interests and releases them independently", () => {
  const a = provider("activity", activity);
  const visible = visibleThreads();
  const off = visible.interest([ref]);
  visible.use(a.store as never);
  const other = { ...ref, host: "mac" };
  const release = visible.interest([ref, other]);
  expect(a.store.setInterest).toHaveBeenLastCalledWith([ref, other]);
  off();
  expect(a.store.setInterest).toHaveBeenCalledTimes(2);
  release();
  expect(a.store.setInterest).toHaveBeenLastCalledWith([]);
});

it("passes the observed event sequence to the saved result owner", async () => {
  const results = provider("results", {});
  let live: Features = initial();
  const close = loadFeatures({ "../features/results/entry.ts": results.load }, (s) => {
    live = s;
  });
  await Promise.resolve();
  await live.results?.set({ ...ref, seq: 15 }, true, 7, "operation");
  expect(results.store.set).toHaveBeenCalledWith({ ...ref, seq: 15 }, true, 7, "operation");
  close();
});
