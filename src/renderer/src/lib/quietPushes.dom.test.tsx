/**
 * The readers that skip a push that moved none of the facts they read (lib/sameMetas.ts): the rail's marks, a master's
 * board and the folder's history. Three proofs each: no field outside its list can change its answer, over a long run
 * of random pushes it answers what a fresh read answers, and a run of quiet pushes costs it no pass at all.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMetaLink } from "../test/fakeMetaLink";
import { junkOutside, META_FIELDS, nextPush, randomMeta, seeded, type Rand } from "../test/randomMetas";
import { useWorkspaceMarks } from "../chrome/WorkspaceRowMarks";
import { subtreeOf } from "../surfaces/threads/master/agentSummary";
import { BoardDigests, boardLayout, LAYOUT_FIELDS, useBoardLayout, type LayoutFacts } from "../surfaces/threads/master/useMasterModel";
import { aliasKeys } from "./linkedRail";
import { sameMetas } from "./sameMetas";
import { loadLastSeen, seenFloor } from "./sessionSeen";
import { HISTORY_FIELDS, summaryFromMeta } from "./sessionStore";
import { MARK_FIELDS, workspaceMarks, type WorkspaceMark } from "./sidebarRows";
import { sessionStore } from "./tcserver/store";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "./tcserver/types";
import { workspaceStore } from "./tcserver/workspaces";

const passes = vi.hoisted(() => ({ marks: 0 }));
vi.mock("./sidebarRows", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sidebarRows")>();
  return { ...actual, workspaceMarks: (...args: Parameters<typeof actual.workspaceMarks>) => (passes.marks++, actual.workspaceMarks(...args)) };
});

const workspaces = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, name: `w${i}`, path: `/w${i}`, environmentId: "local", createdAt: 1 }) as WorkspaceMeta);
const projects = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, name: `p${i}`, workspaceId: `w${i}`, cwd: `/w${i}`, environmentId: "local", archived: i === 3 }) as ProjectMeta);
const catalog = { workspaces, projects };
const world = (rand: Rand, n = 40) => Array.from({ length: n }, (_, i) => randomMeta(i, rand));

/** What a row draws of a mark, and the thread `shareMarks` compares it by. */
const drawn = (marks: Map<string, WorkspaceMark>) =>
  [...marks].map(([path, m]) => [path, m.unread, m.mark?.state, m.mark?.more, m.mark?.about.id]).sort();

const LANDED = ["t5", "local:t6", "env_real:t7", "t6", "gone"];
const facts = (metas: readonly SessionMeta[]): LayoutFacts => {
  const kids = new Map<string, SessionMeta[]>();
  for (const m of metas) if (m.parentId) (kids.get(m.parentId) ?? kids.set(m.parentId, []).get(m.parentId)!).push(m);
  return { landed: LANDED, landedAt: { t5: 300, "local:t6": 200, t6: 100 }, finishedAt: 50, asks: (id) => !!metas.find((m) => m.id === id)?.serverAsks || subtreeOf(kids, id).some((m) => m.status === "waiting") };
};
const layoutOf = (metas: readonly SessionMeta[], masterId: string) => {
  const byId = new Map(metas.map((m) => [m.id, m]));
  return boardLayout(masterId, metas, (id) => byId.get(id) ?? null, [], [], undefined, () => true, () => false, facts(metas));
};

describe("a field outside a reader's list changes nothing it answers", () => {
  const readers: [string, readonly (keyof SessionMeta)[], (metas: readonly SessionMeta[]) => unknown][] = [
    ["the rail's marks", MARK_FIELDS, (metas) => workspaceMarks(metas, catalog, { t4: 250 }, 100)],
    ["a master's board", LAYOUT_FIELDS, (metas) => ["t0", "t1", "t2"].map((id) => layoutOf(metas, id))],
    ["a folder's history", HISTORY_FIELDS, (metas) => metas.filter((m) => !m.parentId).sort((a, b) => b.updatedAt - a.updatedAt).map(summaryFromMeta)],
  ];
  it.each(readers)("%s", (_, list, read) => {
    const rand = seeded(7);
    for (let round = 0; round < 200; round++) {
      const metas = world(rand);
      const junked = metas.map((m) => junkOutside(m, list, rand));
      expect(read(junked)).toEqual(read(metas));
    }
    // The fields are dealt values that do move the answer, so the rounds above are a test.
    const metas = world(rand);
    expect(read(metas.map((m) => junkOutside(m, ["id"], rand)))).not.toEqual(read(metas));
  });
});

describe("over random pushes", () => {
  let link: FakeMetaLink;
  let held: Map<string, SessionMeta>;
  const send = (meta: SessionMeta) => {
    held.set(meta.id, meta);
    link.push({ push: "session", session: meta } as never);
  };
  const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(40); });
  beforeEach(async () => {
    vi.useFakeTimers();
    passes.marks = 0;
    sessionStore.reset();
    workspaceStore.reset();
    workspaceStore.hydrate([{ environmentId: "local", workspaces, projects }] as never);
    held = new Map(world(seeded(3)).map((m) => [m.id, m]));
    link = new FakeMetaLink();
    link.metas = [...held.values()];
    sessionStore.attach(link);
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStore.reset();
    workspaceStore.reset();
    vi.useRealTimers();
  });

  it("the marks and the board read as a fresh pass does after each of 1,500 pushes", async () => {
    const rand = seeded(11);
    const digests = new BoardDigests();
    const marks = renderHook(() => useWorkspaceMarks());
    const live = () => true;
    const none: never[] = [];
    const landedAt = { t5: 300, "local:t6": 200, t6: 100 };
    const board = renderHook(() => useBoardLayout("t0", none, none, live, digests, null, LANDED, landedAt, 50));
    let kept = 0;
    for (let i = 0; i < 1500; i++) {
      const before = passes.marks;
      // Now and then a thread leaves, comes back or speaks through its digest.
      if (i % 97 === 5) link.push({ push: "session-removed", sessionIds: ["t30"] } as never);
      else if (i % 61 === 7) act(() => digests.set("t5", { since: Math.floor(rand() * 500), eta: { job: { between: rand() < 0.5 } } } as never));
      else {
        const of = [...held.values()];
        send(nextPush(of[Math.floor(rand() * of.length)], rand));
      }
      await flush();
      if (passes.marks === before) kept++;
      const metas = sessionStore.metas();
      expect(drawn(marks.result.current)).toEqual(drawn(workspaceMarks(metas, workspaceStore.getSnapshot(), loadLastSeen(), seenFloor(), aliasKeys(workspaces).path)));
      const fresh = boardLayout("t0", metas, (id) => sessionStore.metaOf(id), [], [], undefined, live, () => false, { ...facts(metas), blocked: null, digestOf: digests.get, hostIdOf: (slot) => sessionStore.hostIdOf(slot) });
      expect(board.result.current).toEqual(fresh);
    }
    expect(kept).toBeGreaterThan(700);
  });

  it("100 pushes of a step, a context and a count cost the marks and the board no pass", async () => {
    renderHook(() => useWorkspaceMarks());
    const live = () => true;
    const none: never[] = [];
    renderHook(() => useBoardLayout("t0", none, none, live));
    await flush();
    const subagents = vi.spyOn(sessionStore, "childrenOf");
    const first = passes.marks;
    for (let i = 0; i < 100; i++) {
      const meta = held.get(`t${i % 40}`)!;
      send({ ...meta, activity: `step ${i}`, statusDetail: `step ${i}`, context: { tokens: i, window: 1_000_000 }, tasks: { done: i, total: 100, current: `task ${i}` } } as SessionMeta);
      await flush();
    }
    expect(passes.marks - first).toBe(0);
    expect(subagents).toHaveBeenCalledTimes(0);
    const child = [...held.values()].find((m) => m.masterId === "t0" && !m.parentId && !m.archived)!;
    send({ ...child, status: child.status === "waiting" ? "idle" : "waiting" });
    await flush();
    expect(passes.marks - first).toBe(1);
    expect(subagents.mock.calls.length).toBeGreaterThan(0);
  });
});

it("sameMetas: the same threads in the same places, with the named facts alike by value", () => {
  const metas = world(seeded(1), 6);
  expect(META_FIELDS.length).toBeGreaterThan(50);
  expect(sameMetas(metas, metas.map((m) => ({ ...m, context: null })), MARK_FIELDS)).toBe(true);
  expect(sameMetas(metas, metas.map((m) => ({ ...m, background: m.background && structuredClone(m.background) })), MARK_FIELDS)).toBe(true);
  expect(sameMetas(metas, metas.slice(1), MARK_FIELDS)).toBe(false);
  expect(sameMetas(metas, [metas[1], metas[0], ...metas.slice(2)], MARK_FIELDS)).toBe(false);
  expect(sameMetas(metas, metas.map((m, i) => (i === 5 ? { ...m, updatedAt: -1 } : m)), MARK_FIELDS)).toBe(false);
});
