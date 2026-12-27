import { afterEach, describe, expect, it } from "vitest";
import { FakeMetaLink, wireMeta } from "../test/fakeMetaLink";
import { leaf, leafIds, newTab, type WorkspaceTab } from "./layout";
import { masterIdsNow } from "./masterThread";
import { normalizeProjectPath, sameProjectPath } from "./recents";
import { newSession, type Session } from "./session";
import { listSessionsByProject, summaryFromMeta } from "./sessionStore";
import { sessionStore, type SessionShell } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";
import { filterTabsForProjectId, filterTabsForWorkspace, sessionById, tabArchived, tabProjectKey, workspaceTabCwd } from "./workspaceTabGroups";
import type { Catalog } from "./projectContext";
import { workspaceIdOf } from "./tcserver/workspaces";

/**
 * What a window of many tabs asks of its lists, against the plain way each was
 * asked before: a search from the top of the list for every tab, a pass over
 * every row for each reader, every field of every open session at each flush.
 * The plain way is kept here and nowhere else. Every list, session and meta is
 * frozen after each step, so a change in place throws.
 */
const plain = {
  session: <S extends { id: string }>(sessions: readonly S[], id: string) => sessions.find((s) => s.id === id),
  projectKey(tab: WorkspaceTab, sessions: readonly SessionShell[]): string | null {
    const ids = leafIds(tab.layout);
    const focused = ids.indexOf(tab.focusedId);
    if (focused > 0) ids.unshift(...ids.splice(focused, 1));
    for (const id of ids) {
      const session = sessions.find((s) => s.id === id);
      if (session?.projectId) return session.projectId;
    }
    return null;
  },
  archived(tab: WorkspaceTab, sessions: readonly SessionShell[]): boolean {
    const held = leafIds(tab.layout).map((id) => sessions.find((s) => s.id === id)).filter((s) => s != null);
    return held.length > 0 && held.every((s) => s.archived);
  },
  inWorkspace(tab: WorkspaceTab, sessions: readonly SessionShell[], id: string | null, focusedOnly: boolean): boolean {
    if (focusedOnly) {
      const focused = sessions.find((s) => s.id === tab.focusedId);
      return !!focused && workspaceIdOf(focused, CATALOG.projects, CATALOG.workspaces) === id;
    }
    for (const leafId of leafIds(tab.layout)) {
      const session = sessions.find((s) => s.id === leafId);
      if (session) return workspaceIdOf(session, CATALOG.projects, CATALOG.workspaces) === id;
    }
    return true;
  },
  cwd(tab: WorkspaceTab, sessions: readonly Session[]): string | null {
    for (const id of leafIds(tab.layout)) {
      const session = sessions.find((s) => s.id === id);
      if (session?.cwd && session.cwd !== "~") return session.cwd;
    }
    return null;
  },
  path: (path: string) => path.replace(/\/+$/, "") || "/",
  masters: (metas: readonly SessionMeta[]) => metas.filter((m) => m.isMaster).map((m) => m.id).sort(),
  history: (metas: readonly SessionMeta[], cwd: string) =>
    metas
      .filter((m) => !m.parentId && plain.path(m.cwd) === plain.path(cwd))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(summaryFromMeta),
};

/** The shells as each flush made them before: every field of every open session read, the old shell kept when all are equal. */
class PlainShells {
  shells: SessionShell[] = [];
  flush(sessions: readonly Session[], keys: readonly (keyof SessionShell)[]): void {
    const next = sessions.map((session, i) => {
      const previous = this.shells[i]?.id === session.id ? this.shells[i] : undefined;
      if (previous && keys.every((key) => previous[key] === session[key])) return previous;
      return Object.fromEntries(keys.map((key) => [key, session[key]])) as unknown as SessionShell;
    });
    if (next.length !== this.shells.length || next.some((shell, i) => shell !== this.shells[i])) this.shells = next;
  }
}

const CATALOG = {
  loaded: true,
  workspaces: [
    { id: "w1", name: "One", path: "/repo/one", environmentId: "local" },
    { id: "w2", name: "Two", path: "/repo/two", environmentId: "local" },
  ],
  projects: ["p0", "p1", "p2"].map((id, i) => ({ id, name: id, workspaceId: i ? "w1" : "w2", environmentId: "local" })),
} as unknown as Catalog;
const FOLDERS = ["/repo/one", "/repo/one/", "/repo/two", "/repo/two//", "/repo/one/in", "/", "", "~"];

/** Numbers that look picked by chance and are the same at every run. */
const chance = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => sessionStore.reset());

describe("a window of many tabs", () => {
  it.each([1, 2, 3])("answers as the plain way does, row for row and in order, over a run of changes (%i)", async (seed) => {
    const next = chance(seed);
    const pick = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!;
    const link = new FakeMetaLink();
    const rows = new Map<string, Omit<SessionMeta, "environmentId">>();
    const row = (id: string, over: Partial<SessionMeta> = {}) => {
      const made = { ...(rows.get(id) ?? wireMeta(id, { cwd: pick(FOLDERS), projectId: pick(["p0", "p1", "p2", null]), updatedAt: Math.floor(next() * 40), createdAt: rows.size })), ...over };
      rows.set(id, made);
      return made;
    };
    for (let i = 0; i < 60; i++) row(`t${i}`, { isMaster: i % 9 === 0, archived: i % 7 === 3, parentId: i % 5 === 4 ? `t${i - 1}` : null });
    link.metas = [...rows.values()];
    sessionStore.attach(link);
    await sessionStore.ready();

    let tabs: WorkspaceTab[] = [];
    let made = 0;
    const tabOf = (id: string, beside?: string): WorkspaceTab => {
      const tab = { ...newTab(id), id: `tab${made++}` };
      if (!beside) return tab;
      return { ...tab, layout: { type: "split", id: `s${made}`, dir: "right", sizes: [0.5, 0.5], children: [leaf(id), leaf(beside)] }, focusedId: pick([id, beside]) } as WorkspaceTab;
    };
    const open = (id: string, beside?: string) => {
      tabs = [...tabs, tabOf(id, beside)];
      const held = [id, beside].filter((x): x is string => !!x && !x.startsWith("gone"));
      sessionStore.mutate((prev) => [
        ...prev,
        ...held.filter((x) => !prev.some((s) => s.id === x)).map((x) => sessionStore.get(x) ?? { ...newSession("local", "claude", "/repo/one"), id: x }),
      ]);
    };
    const close = (tab: WorkspaceTab) => {
      tabs = tabs.filter((t) => t !== tab);
      const kept = new Set(tabs.flatMap((t) => leafIds(t.layout)));
      sessionStore.mutate((prev) => prev.filter((s) => kept.has(s.id)));
    };

    const old = new PlainShells();
    let keys: (keyof SessionShell)[] = [];
    const off = sessionStore.subscribe(() => {
      const shells = sessionStore.getShells();
      if (shells.length) keys = Object.keys(shells[0]!) as (keyof SessionShell)[];
      old.flush(sessionStore.getSnapshot(), keys);
    });
    let masters = { key: "", set: masterIdsNow() };
    let shellsWere = sessionStore.getShells();
    let oldWere = old.shells;
    const seen = { masterSets: new Set<unknown>(), shells: 0, archivedTabs: 0, missingTabs: 0, history: 0 };

    const check = async (what: string) => {
      const sessions = sessionStore.getSnapshot();
      const shells = sessionStore.getShells();
      const metas = sessionStore.metas();
      for (const list of [sessions, shells, metas]) { list.forEach((x) => Object.freeze(x)); Object.freeze(list); }

      // The shells: the same fields, and a new object exactly where the plain way made one.
      expect(shells, what).toEqual(old.shells);
      expect(shells === shellsWere, what).toBe(old.shells === oldWere);
      expect(shells.map((s, i) => s === shellsWere[i]), what).toEqual(old.shells.map((s, i) => s === oldWere[i]));
      if (shells !== shellsWere) seen.shells++;
      shellsWere = shells;
      oldWere = old.shells;

      // The title bar's tabs.
      for (const tab of tabs) {
        expect(tabProjectKey(tab, shells), what).toBe(plain.projectKey(tab, shells));
        expect(tabArchived(tab, shells), what).toBe(plain.archived(tab, shells));
        expect(workspaceTabCwd(tab, sessions), what).toBe(plain.cwd(tab, sessions));
        for (const id of leafIds(tab.layout)) expect(sessionById(sessions, id), what).toBe(plain.session(sessions, id));
        if (plain.archived(tab, shells)) seen.archivedTabs++;
        if (!plain.session(sessions, tab.focusedId)) seen.missingTabs++;
      }
      for (const project of ["p0", "p1", null])
        expect(filterTabsForProjectId(tabs, shells, project).map((t) => t.id), what).toEqual(tabs.filter((t) => plain.projectKey(t, shells) === project).map((t) => t.id));
      for (const focusedOnly of [false, true])
        for (const workspace of ["w1", "w2", null])
          expect(filterTabsForWorkspace(tabs, shells, CATALOG, workspace, focusedOnly).map((t) => t.id), what).toEqual(tabs.filter((t) => plain.inWorkspace(t, shells, workspace, focusedOnly)).map((t) => t.id));

      // The masters: the same ids in the same order, and the same set while none was gained or lost.
      const ids = plain.masters(metas);
      const set = masterIdsNow();
      expect([...set], what).toEqual(ids);
      expect(set === masters.set, what).toBe(ids.join("\n") === masters.key);
      masters = { key: ids.join("\n"), set };
      seen.masterSets.add(set);

      // The history list.
      for (const cwd of ["/repo/one", "/repo/two/", "/"]) {
        const list = await listSessionsByProject(cwd);
        expect(list, what).toEqual(plain.history(metas, cwd));
        seen.history = Math.max(seen.history, list.length);
      }
    };

    masters = { key: plain.masters(sessionStore.metas()).join("\n"), set: masterIdsNow() };
    open("t0");
    open("t1", "t3");
    open("gone1");
    await tick();
    await check("the first tabs");

    const say = (meta: Omit<SessionMeta, "environmentId">) => link.push({ push: "session", session: meta as SessionMeta });
    const acts: Record<string, () => void> = {
      rename: () => say(row(pick([...rows.keys()]), { title: `Named ${made++}` })),
      "archive or bring back": () => { const id = pick([...rows.keys()]); say(row(id, { archived: !rows.get(id)!.archived })); },
      "archive one a tab holds": () => { const id = pick(sessionStore.getIds()); if (rows.has(id)) say(row(id, { archived: !rows.get(id)!.archived })); },
      "a master gained or lost": () => { const id = pick([...rows.keys()]); say(row(id, { isMaster: !rows.get(id)!.isMaster })); },
      "one master lost as another is gained": () => {
        const [was, now] = [[...rows.values()].find((m) => m.isMaster && !m.archived), [...rows.values()].find((m) => !m.isMaster && !m.archived)];
        if (was) say(row(was.id, { isMaster: false }));
        if (now) say(row(now.id, { isMaster: true }));
      },
      "another project": () => say(row(pick([...rows.keys()]), { projectId: pick(["p0", "p1", "p2", null]) })),
      "another folder": () => say(row(pick([...rows.keys()]), { cwd: pick(FOLDERS) })),
      "a turn starts or ends": () => { const id = pick([...rows.keys()]); say(row(id, { status: rows.get(id)!.status === "running" ? "idle" : "running", updatedAt: 40 + made++ })); },
      "words alone": () => say(row(pick([...rows.keys()]), { activity: `Reading ${made++}` } as Partial<SessionMeta>)),
      "a new thread": () => say(row(`new${made++}`, { isMaster: next() < 0.3 })),
      "a thread deleted": () => { const id = pick([...rows.keys()]); rows.delete(id); link.push({ push: "session-removed", sessionIds: [id] } as never); },
      "a tab opens": () => open(pick([...rows.keys()]), next() < 0.3 ? pick([...rows.keys()]) : undefined),
      "a tab of a thread nobody has": () => open(`gone${made}`),
      "a tab closes": () => { if (tabs.length > 2) close(pick(tabs)); },
      "a tab closes and opens again": () => { const tab = pick(tabs); const [id] = leafIds(tab.layout); close(tab); if (rows.has(id!)) open(id!); },
      "the tabs in another order": () => { tabs = [...tabs].reverse(); sessionStore.mutate((prev) => [...prev].reverse()); },
      "a streamed part": () => { const id = pick(sessionStore.getIds()); if (id) sessionStore.patch(id, { blocks: [] }); },
      "a session's own model": () => { const id = pick(sessionStore.getIds()); if (id) sessionStore.patch(id, { model: `m${made++}` }); },
    };
    for (let i = 0; i < 240; i++) {
      const name = i < Object.keys(acts).length ? Object.keys(acts)[i]! : pick(Object.keys(acts));
      acts[name]!();
      await tick();
      await tick();
      await check(`step ${i}: ${name}`);
      // No row is kept for a closed tab.
      expect((sessionStore as unknown as { shelled: Session[] }).shelled).toBe(sessionStore.getSnapshot());
    }
    off();
    // The run met every case it is meant to hold.
    expect(seen.masterSets.size).toBeGreaterThan(5);
    expect(seen.shells).toBeGreaterThan(30);
    expect(seen.archivedTabs).toBeGreaterThan(0);
    expect(seen.missingTabs).toBeGreaterThan(0);
    expect(seen.history).toBeGreaterThan(3);
  });

  it("the first of two sessions with one id wins, as a search from the top has it", () => {
    const first = { id: "a", projectId: "p1", archived: true };
    const list = [{ id: "b", projectId: null }, first, { id: "a", projectId: "p2", archived: false }];
    expect(sessionById(list, "a")).toBe(first);
    expect(tabProjectKey({ ...newTab("a"), id: "t" }, list as never)).toBe("p1");
    expect(tabArchived({ ...newTab("a"), id: "t" }, list as never)).toBe(true);
    expect(sessionById(list, "nobody")).toBeUndefined();
  });

  it("a folder's name reads as it did, with and without slashes at its end", () => {
    for (const path of ["", "/", "//", "/a", "/a/", "/a//", "a", "C:\\a\\", "~", " ", "/a/ "]) expect(normalizeProjectPath(path)).toBe(plain.path(path));
    expect(sameProjectPath("/a/", "/a")).toBe(true);
    expect(sameProjectPath("", "/")).toBe(true);
  });
});
