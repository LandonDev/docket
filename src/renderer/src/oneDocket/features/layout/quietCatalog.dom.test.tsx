// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ProjectMetaSchema, WorkspaceMetaSchema } from "@shared/wireSchemas";
import type { Link } from "../../../lib/tcserver/store";
import type { ServerPush, ThreadDefaults, WorkspaceIcon } from "../../../lib/tcserver/types";
import { WorkspaceGlyph } from "../../../chrome/WorkspaceGlyph";
import { ProjectMark } from "./ProjectMark";
import { workspaceIdentity } from "../../identity";
import { useWorkspaceCatalog, useWorkspaceIcon, workspaceStore } from "../../../lib/tcserver/workspaces";

type Row = Record<string, unknown> & { id: string };
const PNG = "data:image/png;base64,AAAA";
const DEFAULTS: ThreadDefaults = { provider: "claude", model: "", reasoning: "medium", permission: "edits" };
const workspace = (id: string, over: object = {}): Row => ({ id, name: id, path: `/home/me/${id}`, git: true, createdAt: 1, ...over });
const project = (id: string, over: object = {}): Row => ({ id, workspaceId: "w1", name: id, mode: "local", branch: null, cwd: "/home/me/w1", archived: false, createdAt: 1, ...over });

/** A computer that answers what it holds, a fresh copy each time as the wire does. */
class Host implements Link {
  profile = "local" as const;
  connected = true;
  workspaces: Row[] = [];
  projects: Row[] = [];
  defaults: { defaults: ThreadDefaults; overridden: boolean } = { defaults: DEFAULTS, overridden: false };
  icons = new Map<string, WorkspaceIcon>();
  asked: string[] = [];
  /** Asks this computer refuses. */
  refuses = new Set<string>();
  private open = new Set<() => void>();
  private pushes = new Set<(push: ServerPush) => void>();
  constructor(readonly environmentId: string) {}
  request<T>(method: string, params?: unknown): Promise<T> {
    this.asked.push(method);
    if (!this.connected || this.refuses.has(method)) return Promise.reject(new Error("no"));
    const id = (params as { workspaceId?: string } | undefined)?.workspaceId;
    const answer = method === "workspace.list" ? this.workspaces : method === "project.list" ? this.projects : method === "defaults.get" ? this.defaults
      : method === "workspace.icon" ? (this.icons.get(id!) ?? { dataUrl: null, host: null }) : null;
    return Promise.resolve(structuredClone(answer) as T);
  }
  onPush(l: (push: ServerPush) => void) {
    this.pushes.add(l);
    return () => this.pushes.delete(l);
  }
  onOpen(l: () => void) {
    this.open.add(l);
    return () => this.open.delete(l);
  }
  onClose() {
    return () => {};
  }
  /** The link drops and returns. */
  returns() {
    for (const l of this.open) l();
  }
  push(push: unknown) {
    for (const l of this.pushes) l(push as ServerPush);
  }
}

const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));
const host = (id: string, workspaces: Row[] = [], projects: Row[] = []): Host => Object.assign(new Host(id), { workspaces, projects });
async function attached(...hosts: Host[]) {
  for (const h of hosts) workspaceStore.attach(h);
  await settle();
}
/** How often the catalog's listeners are told while `run` runs, and whether each telling brought a new catalog. */
async function told(run: () => unknown): Promise<number> {
  let n = 0;
  let last = workspaceStore.getSnapshot();
  const off = workspaceStore.subscribe(() => {
    n++;
    expect(workspaceStore.getSnapshot()).not.toBe(last);
    last = workspaceStore.getSnapshot();
  });
  run();
  await settle();
  off();
  return n;
}

afterEach(() => {
  cleanup();
  workspaceStore.reset();
  localStorage.clear();
});

describe("an answer that says what is held", () => {
  it("tells nobody when a link returns, by push or by read, with every computer's rows where they were", async () => {
    const a = host("a", [workspace("w1"), workspace("w2")], [project("p1")]);
    const b = host("b", [workspace("w3")], [project("p2", { workspaceId: "w3" })]);
    await attached(a, b);
    const held = workspaceStore.getSnapshot();
    expect(await told(() => (a.returns(), b.returns()))).toBe(0);
    expect(await told(() => (b.push({ push: "projects", projects: b.projects }), a.push({ push: "projects", projects: a.projects }), a.push({ push: "workspaces", workspaces: a.workspaces })))).toBe(0);
    expect(workspaceStore.getSnapshot()).toBe(held);
    // Asked again all the same: the read is what finds a change.
    expect(a.asked.filter((m) => m === "workspace.list")).toHaveLength(2);
  });

  it("still says the lists are in at the first answer, an empty one too", async () => {
    expect(workspaceStore.getSnapshot().loaded).toBe(false);
    const a = host("a");
    expect(await told(() => workspaceStore.attach(a))).toBeGreaterThan(0);
    expect(workspaceStore.getSnapshot().loaded).toBe(true);
    expect(await told(() => a.returns())).toBe(0);
  });
});

describe("a real change reaches every reader", () => {
  // The wire schemas are held to the types they mirror, so a field added later is dealt here with no word in this file.
  // A value is one no screen reads (the store looks at an id, a path and a computer alone), changed deep inside.
  const deep = (n: number) => ({ list: [{ at: n }] });
  const lists = [
    ["workspace", Object.keys(WorkspaceMetaSchema.shape), "workspaces", workspace("w1")],
    ["project", Object.keys(ProjectMetaSchema.shape), "projects", project("p1")],
  ] as const;
  for (const [what, fields, list, plain] of lists)
    it(`any one field of a ${what}: added, moved, gone`, async () => {
      expect(fields).toContain("linkId");
      const row: Row = { ...Object.fromEntries(fields.map((field) => [field, deep(0)])), ...plain };
      const a = host("a", [workspace("w1"), workspace("w2")], [project("p1"), project("p2")]);
      a[list][0] = row;
      await attached(a);
      const answer = async (next: Row) => {
        const n = await told(() => {
          a[list] = [next, a[list][1]!];
          a.returns();
        });
        expect((workspaceStore.getSnapshot()[list] as Row[]).find((each) => each.id === next.id)).toEqual({ ...next, environmentId: "a" });
        return n;
      };
      for (const field of fields) {
        // An id names a row and a path places it: words, never a shape.
        const [one, two] = field === "id" || field === "path" ? ["one", "two"] : [deep(1), deep(2)];
        const { [field]: _gone, ...rest } = row;
        // A new workspace brings a scope of its own: the row, then its defaults.
        const once = field === "id" && what === "workspace" ? 2 : 1;
        expect(await answer({ ...row, [field]: one } as Row), `${field} moved`).toBe(once);
        expect(await answer({ ...row, [field]: two } as Row), `${field} moved deep inside`).toBe(once);
        if (field !== "id" && field !== "path") expect(await answer(rest as Row), `${field} gone`).toBe(1);
        expect(await answer(row), `${field} back`).toBe(1);
        expect(await answer(row), `${field} the same`).toBe(0);
      }
    });

  it("any one field of a scope's defaults", async () => {
    // A field added to the set does not compile until it is dealt here.
    const moves = {
      provider: ["codex"], model: ["claude-opus-5-5"], reasoning: ["high"], permission: ["safe"], startOn: ["mac", "box"],
      reportTo: [{ environmentId: "a", sessionId: "s1" }, { environmentId: "a", sessionId: "s2" }, { environmentId: "b", sessionId: "s2" }],
    } satisfies { [K in keyof Required<ThreadDefaults>]: NonNullable<ThreadDefaults[K]>[] };
    const a = host("a");
    await attached(a);
    const answer = (defaults: ThreadDefaults, overridden = false) => told(() => ((a.defaults = { defaults, overridden }), a.returns()));
    for (const [field, values] of Object.entries(moves)) {
      for (const value of values) {
        expect(await answer({ ...DEFAULTS, [field]: value }), field).toBe(1);
        expect(workspaceStore.defaultsFor("a", null)).toEqual({ ...DEFAULTS, [field]: value });
      }
      expect(await answer(DEFAULTS), `${field} back`).toBe(1);
    }
    expect(await answer(DEFAULTS, true)).toBe(1);
    expect(workspaceStore.defaultsAt("a", null)?.overridden).toBe(true);
    expect(await answer(DEFAULTS, true)).toBe(0);
  });

  it("on screen: one changed row of several draws, an equal answer draws nothing", async () => {
    const a = host("a", [workspace("w1"), workspace("w2"), workspace("w3")], [project("p1"), project("p2"), project("p3")]);
    await attached(a);
    let drawn = 0;
    const Names = () => {
      const { workspaces, projects } = useWorkspaceCatalog();
      return <Profiler id="names" onRender={() => void drawn++}><b>{[...workspaces, ...projects].map((row) => row.name).join(" ")}</b></Profiler>;
    };
    const view = render(<Names />);
    const answer = async () => {
      drawn = 0;
      a.returns();
      await settle();
      return [drawn, view.container.textContent];
    };
    expect(await answer()).toEqual([0, "w1 w2 w3 p1 p2 p3"]);
    a.workspaces[1] = workspace("w2", { name: "renamed" });
    expect(await answer()).toEqual([1, "w1 renamed w3 p1 p2 p3"]);
    a.projects[2] = project("p3", { name: "moved" });
    expect(await answer()).toEqual([1, "w1 renamed w3 p1 p2 moved"]);
    expect(await answer()).toEqual([0, "w1 renamed w3 p1 p2 moved"]);
  });

  it("rows that come, go or change places, and a computer that drops a project", async () => {
    const a = host("a", [workspace("w1"), workspace("w2")], [project("p1"), project("p2"), project("p3")]);
    const b = host("b", [workspace("w3")], [project("p4")]);
    await attached(a, b);
    const ids = () => workspaceStore.projects.map((p) => p.id);
    expect(await told(() => ((a.projects = [a.projects[0]!, a.projects[2]!]), a.returns()))).toBe(1);
    expect(ids()).toEqual(["p1", "p3", "p4"]);
    expect(await told(() => (a.projects.reverse(), a.returns()))).toBe(1);
    expect(ids()).toEqual(["p3", "p1", "p4"]);
    // A workspace's place is the window's own (`replace`), so the same ones in another order say nothing new.
    expect(await told(() => (a.workspaces.reverse(), a.returns()))).toBe(0);
    a.workspaces.reverse();
    expect(await told(() => ((a.projects = []), a.returns()))).toBe(1);
    expect(ids()).toEqual(["p4"]);
    expect(await told(() => ((a.projects = [project("p5")]), (a.workspaces = [workspace("w2")]), a.returns()))).toBe(1);
    expect(ids()).toEqual(["p4", "p5"]);
    expect(workspaceStore.workspaces.map((w) => w.id)).toEqual(["w2", "w3"]);
  });

  it("a failed read of the defaults, and the equal answer that ends it", async () => {
    const a = host("a");
    await attached(a);
    a.refuses.add("defaults.get");
    expect(await told(() => a.returns())).toBe(1);
    expect(workspaceStore.getSnapshot().defaultsStale.size).toBe(1);
    a.refuses.clear();
    expect(await told(() => a.returns())).toBe(1);
    expect(workspaceStore.getSnapshot().defaultsStale.size).toBe(0);
  });

  it("two computers that hold the same ids and folders: a change on either is its own alone", async () => {
    const both = () => [[workspace("w1"), workspace("w2")], [project("p1"), project("p2")]] as const;
    const a = host("a", ...both()), b = host("b", ...both());
    await attached(a, b);
    const rows = () => [...workspaceStore.workspaces, ...workspaceStore.projects].map((row) => `${row.environmentId} ${row.name}`);
    const first = rows();
    for (const [h, id] of [[b, "b"], [a, "a"]] as const) {
      h.workspaces[0] = workspace("w1", { name: `${id} own` });
      h.projects[1] = project("p2", { name: `${id} own` });
      expect(await told(() => h.returns())).toBe(1);
      expect(rows().filter((row) => row === `${id} ${id} own`)).toHaveLength(2);
      expect(rows().filter((row) => !row.startsWith(id))).toEqual(first.filter((row) => !row.startsWith(id)));
      [h.workspaces, h.projects] = both() as never;
      expect(await told(() => h.returns())).toBe(1);
      expect(rows()).toEqual(first);
    }
    b.workspaces = [];
    expect(await told(() => b.returns())).toBe(1);
    expect(workspaceStore.workspaces.map((w) => w.environmentId)).toEqual(["a", "a"]);
  });

  it("two computers' answers in any order leave the same catalog", async () => {
    // Paths of their own: two at one path keep the first that answered (`replace`), as before.
    const made = () => [host("a", [workspace("w1")], [project("p1"), project("p2")]), host("b", [workspace("w2")], [project("p3", { workspaceId: "w2" })])] as const;
    const rows = () => {
      const { workspaces, projects, defaults, loaded } = workspaceStore.getSnapshot();
      const byId = (x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id);
      return structuredClone({ workspaces: [...workspaces].sort(byId), projects: [...projects].sort(byId), defaults: new Map([...defaults].sort()), loaded });
    };
    const [a, b] = made();
    await attached(a, b);
    const first = rows();
    const order = workspaceStore.projects.map((p) => p.id);
    for (const turn of [[b, a], [a, b], [b], [a], [a, a, b]]) {
      for (const h of turn) {
        h.returns();
        await settle();
      }
      // Whoever answered last, the list reads as it did.
      expect(workspaceStore.projects.map((p) => p.id)).toEqual(order);
      expect(rows()).toEqual(first);
    }
    workspaceStore.reset();
    const [c, d] = made();
    await attached(d, c);
    expect(rows()).toEqual(first);
  });
});

describe("a workspace's icon", () => {
  const glyph = (id: string) => <WorkspaceGlyph key={id} logoPath={null} mascotName={null} color="" projectKey={id} workspaceId={id} />;
  const shown = (el: HTMLElement) => [...el.querySelectorAll("img")].map((img) => img.getAttribute("src"));

  it("draws its own mark when it lands and nothing else, however many land", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `w${i}`);
    const a = host("a", ids.map((id) => workspace(id)));
    for (const id of ids) a.icons.set(id, { dataUrl: `${PNG}${id}`, host: null });
    await attached(a);
    const drawn: Record<string, number> = {};
    const Reader = () => (useWorkspaceCatalog(), (<Profiler id="reader" onRender={(id) => (drawn[id] = (drawn[id] ?? 0) + 1)}><i>{Math.random()}</i></Profiler>));
    const Marks = () => ids.map((id) => <Profiler key={id} id={id} onRender={(at) => (drawn[at] = (drawn[at] ?? 0) + 1)}>{glyph(id)}</Profiler>);
    const view = render(<><Reader /><Marks /></>);
    const n = await told(() => {});
    expect(n).toBe(0);
    expect(shown(view.container)).toEqual(ids.map((id) => `${PNG}${id}`));
    expect(drawn.reader).toBe(1);
    for (const id of ids) expect(drawn[id], id).toBe(2);
    expect(a.asked.filter((m) => m === "workspace.icon")).toHaveLength(ids.length);
  });

  it("that really changes draws the new image in the mark on screen, and goes with its computer", async () => {
    const a = host("a", [workspace("w1")]);
    a.icons.set("w1", { dataUrl: `${PNG}old`, host: "github" });
    await attached(a);
    const Icon = () => <b>{JSON.stringify(useWorkspaceIcon("w1") ?? null)}</b>;
    const view = render(<><Icon />{glyph("w1")}</>);
    const said = () => JSON.parse(view.container.querySelector("b")!.textContent!) as WorkspaceIcon | null;
    await settle();
    expect(said()).toEqual({ dataUrl: `${PNG}old`, host: "github" });
    act(() => workspaceStore.reset());
    expect(said()).toBeNull();
    expect(shown(view.container)).toEqual([]);
    a.icons.set("w1", { dataUrl: `${PNG}new`, host: "gitlab" });
    await attached(a);
    workspaceStore.icon("w1");
    await settle();
    expect(said()).toEqual({ dataUrl: `${PNG}new`, host: "gitlab" });
    expect(shown(view.container)).toEqual([`${PNG}new`]);
    act(() => workspaceStore.detach("a"));
    expect(said()).toBeNull();
  });

  it("is asked once its computer's link opens, though its lists were already held (the launch mirror's)", async () => {
    const a = host("a", [workspace("w1", { linkId: "wl_1" })]);
    a.icons.set("w1", { dataUrl: PNG, host: null });
    workspaceStore.hydrate([{ environmentId: "a", workspaces: a.workspaces, projects: [] }]);
    const identity = workspaceIdentity({ workspaces: workspaceStore.workspaces, primary: "a", box: "a", ownOrder: [], workOn: new Set(), reachable: new Set(["a"]), links: [] });
    const view = render(<ProjectMark group={identity.tabs[0]!.code[0]!} />);
    await settle();
    expect(shown(view.container)).toEqual([]);
    // The link is there before it is open, and an ask on it then is refused.
    a.connected = false;
    act(() => workspaceStore.attach(a));
    await settle();
    expect(shown(view.container)).toEqual([]);
    a.connected = true;
    const lists = await told(() => a.returns());
    expect(shown(view.container)).toEqual([PNG]);
    // The two sets of defaults alone are new; the lists were the mirror's.
    expect(lists).toBe(2);
    a.returns();
    await settle();
    expect(a.asked.filter((m) => m === "workspace.icon")).toHaveLength(1);
  });
});
