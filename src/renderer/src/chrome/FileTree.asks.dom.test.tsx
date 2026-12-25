// @vitest-environment jsdom
// How many folders the window asks a host for after an agent's tool result, by what is on screen.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FsEntry } from "../lib/fs";

const state = vi.hoisted(() => ({
  dirs: new Map<string, FsEntry[]>(),
  failing: new Set<string>(),
  asks: [] as string[],
}));

vi.mock("../lib/fs", () => ({
  basename: (path: string) => path.slice(path.lastIndexOf("/") + 1),
  listDir: async (_env: string, path: string) => {
    state.asks.push(path);
    if (state.failing.has(path)) throw new Error("link down");
    return state.dirs.get(path) ?? [];
  },
}));
vi.mock("../lib/connection", () => ({ LOCAL_ENVIRONMENT_ID: "local", registry: { primary: () => ({ environmentId: "local" }), primaryEnvironmentId: "local" } }));
vi.mock("../lib/linkMayCore", () => ({ useLinkMay: () => true }));
vi.mock("../lib/connection/degraded", () => ({ useHostHeld: () => null }));
vi.mock("../lib/tcserver/projects", () => ({ environmentOfCwd: () => "local", hostOfCwd: () => "local" }));
vi.mock("../lib/editorConfig", () => ({ useEditorConfig: () => null }));
vi.mock("../lib/openInEditor", () => ({ editorLabelFor: () => null, openInEditor: vi.fn() }));
vi.mock("../lib/editorRename", () => ({ applyBeforeMove: vi.fn(), applyWillRename: vi.fn() }));
// No watcher speaks here, as none does for a repo a thread opened.
vi.mock("../lib/projectWatch", () => ({ watchCwd: () => () => {}, onFileEvent: () => () => {} }));
vi.mock("./ConfirmDialog", () => ({ useConfirm: () => async () => true }));

import { FileTree } from "./FileTree";
import { forgetDir, notifyDirsChanged, saveExpanded } from "../lib/fileTree";

const CHECKOUTS = ["/one", "/two", "/three"];
const FOLDERS = ["a", "b", "c"];

const entry = (path: string, isDir = false): FsEntry => ({ name: path.slice(path.lastIndexOf("/") + 1), path, isDir, ignored: false });
const open = (cwd: string) => <FileTree key={cwd} cwd={cwd} onOpenFile={vi.fn()} />;
const paths = () => screen.getAllByRole("treeitem").map((row) => row.dataset.path);
/** Time passes in short steps, since `act` draws once at its end and the window draws between two nudges. */
async function pass(ms: number) {
  for (let at = 0; at <= ms; at += 50) await act(() => vi.advanceTimersByTimeAsync(at === 0 ? 0 : 50));
}

/** Each checkout shown once with its root and three folders open, so the window has listed twelve. */
async function openEach() {
  for (const cwd of CHECKOUTS) {
    const view = render(open(cwd));
    await pass(0);
    expect(screen.getAllByRole("treeitem")).toHaveLength(6);
    view.unmount();
  }
  expect(state.asks).toHaveLength(12);
  state.asks = [];
}

/** AppShell's `nudgeOpenEditors` on a shell result: one nudge at once, one 150 ms later. */
async function shellResult() {
  notifyDirsChanged();
  setTimeout(notifyDirsChanged, 150);
  await pass(1000);
}

describe("folders asked for after a tool result", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.asks = [];
    for (const cwd of CHECKOUTS) {
      state.dirs.set(cwd, FOLDERS.map((name) => entry(`${cwd}/${name}`, true)));
      for (const name of FOLDERS) state.dirs.set(`${cwd}/${name}`, [entry(`${cwd}/${name}/${name}.ts`)]);
      saveExpanded(cwd, new Set([cwd, ...FOLDERS.map((name) => `${cwd}/${name}`)]));
    }
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    state.failing.clear();
    for (const cwd of CHECKOUTS) forgetDir(cwd);
  });

  it("asks nothing with Files shut", async () => {
    await openEach();
    await shellResult();
    expect(state.asks).toHaveLength(0);
  });

  it("asks only for the four folders one tree shows, once a nudge", async () => {
    await openEach();
    render(open("/one"));
    await pass(0);
    state.asks = [];
    await shellResult();
    expect(state.asks).toHaveLength(8);
    expect(new Set(state.asks)).toEqual(new Set(["/one", "/one/a", "/one/b", "/one/c"]));
  });

  it("keeps a folder's rows on screen when its ask fails", async () => {
    render(open("/one"));
    await pass(0);
    const before = paths();
    state.failing.add("/one").add("/one/a");
    await shellResult();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    expect(paths()).toEqual(before);
  });

  it("draws a file written in an opened repo while the turn still runs", async () => {
    render(open("/two"));
    await pass(0);
    state.dirs.set("/two/a", [entry("/two/a/a.ts"), entry("/two/a/new.ts")]);
    // The nudge names no folder: the thread's own folder is its job's, not the repo's.
    notifyDirsChanged();
    await pass(200);
    expect(paths()).toContain("/two/a/new.ts");
  });

  it("shows a write into another checkout when he switches to it, its last rows drawn first", async () => {
    await openEach();
    const view = render(open("/one"));
    await pass(0);
    state.dirs.set("/two/b", [entry("/two/b/b.ts"), entry("/two/b/new.ts")]);
    await shellResult();
    expect(state.asks.some((path) => path.startsWith("/two"))).toBe(false);
    view.rerender(open("/two"));
    expect(paths()).toHaveLength(6);
    await pass(0);
    expect(paths()).toContain("/two/b/new.ts");
  });

  it("opens a folder folded through a refresh on its newest known rows, then asks", async () => {
    render(open("/one"));
    await pass(0);
    fireEvent.click(screen.getByRole("treeitem", { name: "a" }));
    await shellResult();
    state.dirs.set("/one/a", [entry("/one/a/a.ts"), entry("/one/a/new.ts")]);
    fireEvent.click(screen.getByRole("treeitem", { name: "a" }));
    expect(paths()).toContain("/one/a/a.ts");
    await pass(0);
    expect(paths()).toContain("/one/a/new.ts");
  });
});
