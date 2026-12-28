import { describe, expect, it } from "vitest";
import type { Environment } from "./connection/types";
import type { SessionMoveResult } from "@server/shared/contract-session-move";
import { farComputers, moveNoticeException, movePreviewParts, moveTargets, threadBlocker, type FarComputer, type MovableThread } from "./threadMove";
import type { HostEntry } from "@shared/hostFacts";

const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const ENVS = [env("local", "This Mac"), env("env_box", "box"), env("env_b2", "box two")];
type Status = { transport: "open" | "offline" | "reconnecting"; lastHello: { environmentId: string; contract: number; caps: never } | null };
const open = (caps: string[] = ["read", "operate", "approve", "admin"]): Status => ({ transport: "open" as const, lastHello: { environmentId: "x", contract: 1, caps: caps as never } });
const idle: MovableThread = { id: "t", environmentId: "local", status: "idle" };

describe("moveTargets", () => {
  it("a Mac thread can go to every saved host; a host's thread only back to the Mac", () => {
    const all = (): Status => open();
    expect(moveTargets(idle, ENVS, all, false).map((t) => [t.name, t.ok])).toEqual([["box", true], ["box two", true]]);
    expect(moveTargets({ ...idle, environmentId: "env_box" }, ENVS, all, false).map((t) => [t.name, t.ok])).toEqual([["This Mac", true]]);
  });

  it("names why a target is held: a busy thread, a link down", () => {
    expect(moveTargets({ ...idle, status: "running" }, ENVS, () => open(), false)[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/working/) });
    const boxDown = (id: string): Status => (id === "env_box" ? { transport: "reconnecting", lastHello: null } : open());
    expect(moveTargets(idle, ENVS, boxDown, false)[0]).toEqual({ environmentId: "env_box", name: "box", ok: false, reason: "Reconnecting to box…" });
    const macDown = (id: string): Status => (id === "local" ? { transport: "offline", lastHello: null } : open());
    expect(moveTargets(idle, ENVS, macDown, false)[0]).toMatchObject({ ok: false, reason: "this Mac's server is not connected" });
    expect(moveTargets(idle, ENVS, () => open(), true)[0]).toMatchObject({ ok: false, reason: "a move is already running" });
    // The box says the computer is asleep, though this window's link is still open: held, in the one wording.
    const asleep = (id: string) => (id === "env_box" ? "Box is asleep" : null);
    expect(moveTargets(idle, ENVS, () => open(), false, asleep)[0]).toEqual({ environmentId: "env_box", name: "box", ok: false, reason: "Box is asleep" });
    // A prototype with looks pinned stays on its host: the row is held with why, before any press.
    expect(moveTargets({ ...idle, looksPinned: true }, ENVS, () => open(), false)[0]).toMatchObject({ ok: false, reason: "its looks stay on the computer that pinned them" });
  });

  it("offers no target where the other host's key is not an admin key, even while the thread is busy", () => {
    const readKey = (id: string): Status => (id === "env_box" ? open(["read"]) : open());
    expect(moveTargets({ ...idle, environmentId: "env_box" }, ENVS, readKey, false)).toEqual([]);
    expect(moveTargets({ ...idle, environmentId: "env_box", status: "running" }, ENVS, readKey, false)).toEqual([]);
    // From the Mac: the box is no target, box two (admin) still is.
    expect(moveTargets(idle, ENVS, readKey, false).map((t) => t.name)).toEqual(["box two"]);
  });

  it("offers nothing where there is no desktop server (the /ui page)", () => {
    expect(moveTargets({ ...idle, environmentId: "web" }, [env("web", "This host")], () => open(), false)).toEqual([]);
  });
});

describe("moveTargets: every computer of his the box lists (lane N5)", () => {
  const far = (over: Partial<FarComputer> & { environmentId: string; name: string }): FarComputer => ({ kind: "own", up: true, features: ["threads.move"], via: "env_box", ...over });
  const TWO = [env("local", "This Mac"), env("env_box", "box")];
  it("a thread on this Mac or the box goes to his own computers and the giving Mac; a managed or given one is not drawn", () => {
    const list = [far({ environmentId: "pc", name: "Gaming PC" }), far({ environmentId: "giver", name: "MacBook Pro", kind: "giver" }), far({ environmentId: "purdue", name: "Purdue PC", kind: "managed" }), far({ environmentId: "lent", name: "Lent", kind: "given" })];
    expect(moveTargets(idle, TWO, () => open(), false, () => null, list).map((t) => [t.name, t.ok])).toEqual([["box", true], ["Gaming PC", true], ["MacBook Pro", true]]);
    expect(moveTargets({ ...idle, environmentId: "env_box" }, TWO, () => open(), false, () => null, list).map((t) => t.name)).toEqual(["This Mac", "Gaming PC", "MacBook Pro"]);
  });

  it("a thread on a worker goes back to the box, to the Mac and to another worker, each once; a Mac's goes to each worker once", () => {
    const worker = (id: string): Environment => ({ ...env(id, id), via: "env_box" });
    const envs = [...TWO, worker("w1"), worker("w2")];
    const list = [far({ environmentId: "w1", name: "w1" }), far({ environmentId: "w2", name: "w2" })];
    const names = (environmentId: string) => moveTargets({ ...idle, environmentId }, envs, () => open(), false, () => null, list.filter((c) => c.environmentId !== environmentId)).map((t) => [t.name, t.ok]);
    expect(names("w1")).toEqual([["This Mac", true], ["box", true], ["w2", true]]);
    expect(names("env_box")).toEqual([["This Mac", true], ["w1", true], ["w2", true]]);
    expect(names("local")).toEqual([["box", true], ["w1", true], ["w2", true]]);
  });

  it("holds one with why: offline, an older Docket, the box's link down, the thread at work", () => {
    const list = [far({ environmentId: "mini", name: "Mac mini", up: false }), far({ environmentId: "pc", name: "Gaming PC", features: [] })];
    expect(moveTargets(idle, TWO, () => open(), false, () => null, list).slice(1)).toEqual([
      { environmentId: "mini", name: "Mac mini", ok: false, reason: "Mac mini is offline" },
      { environmentId: "pc", name: "Gaming PC", ok: false, reason: "Gaming PC runs a Docket that takes no moved threads; update it" }
    ]);
    const boxDown = (id: string): Status => (id === "env_box" ? { transport: "reconnecting", lastHello: null } : open());
    expect(moveTargets(idle, TWO, boxDown, false, () => null, [far({ environmentId: "pc", name: "Gaming PC" })])[1]).toMatchObject({ ok: false, reason: "the box is not connected" });
    expect(moveTargets({ ...idle, status: "running" }, TWO, () => open(), false, () => null, [far({ environmentId: "pc", name: "Gaming PC" })])[1]).toMatchObject({ ok: false, reason: expect.stringMatching(/working/) });
    // Over a box key that is not admin: not drawn.
    expect(moveTargets(idle, TWO, (id) => (id === "env_box" ? open(["read"]) : open()), false, () => null, [far({ environmentId: "pc", name: "Gaming PC" })])).toEqual([]);
  });

  it("farComputers: the box's rows less this window's own hosts, each once", () => {
    const row = (environmentId: string, name: string, extra: Partial<HostEntry> = {}): HostEntry => ({ environmentId, name, link: "up", kind: "own", features: ["threads.move"], facts: {}, ...extra }) as unknown as HostEntry;
    const rows = { env_box: { mac: row("mac", "This Mac"), pc: row("pc", "Gaming PC"), mini: row("mini", "Mac mini", { link: "down" } as Partial<HostEntry>) } };
    expect(farComputers(rows, { local: "mac", env_box: "box" })).toEqual([
      { environmentId: "pc", name: "Gaming PC", kind: "own", up: true, features: ["threads.move"], via: "env_box" },
      { environmentId: "mini", name: "Mac mini", kind: "own", up: false, features: ["threads.move"], via: "env_box" }
    ]);
  });
});

describe("threadBlocker", () => {
  it("only a settled root with nothing queued moves", () => {
    expect(threadBlocker(idle)).toBeNull()
    expect(threadBlocker({ ...idle, status: "error" })).toBeNull();
    expect(threadBlocker({ ...idle, draft: true })).toBeNull();
    expect(threadBlocker({ ...idle, parentId: "p" })).toMatch(/subagent/);
    expect(threadBlocker({ ...idle, status: "paused" })).toMatch(/paused/);
    expect(threadBlocker({ ...idle, treeHasLiveWork: true })).toMatch(/working/);
    expect(threadBlocker({ ...idle, status: "watching" })).toMatch(/working/);
    expect(threadBlocker({ ...idle, queued: 2 })).toMatch(/queued/);
  });
});

describe("movePreviewParts", () => {
  it("says what the move carries: the branch and its uncommitted files, or that there is none", () => {
    expect(movePreviewParts(null)).toEqual(["Checking the branch…"]);
    expect(movePreviewParts("error")).toEqual([expect.stringMatching(/Could not read the branch/)]);
    expect(movePreviewParts({ branch: "ios/home", detached: false, worktree: false, dirty: 3, origin: true })).toEqual(["Branch ios/home travels too", "3 uncommitted files travel too"]);
    expect(movePreviewParts({ branch: "ios/home", detached: false, worktree: true, dirty: 1, origin: false })).toEqual(["Branch ios/home travels too", "1 uncommitted file travels too"]);
    expect(movePreviewParts({ branch: "master", detached: false, worktree: false, dirty: 0, origin: true })).toEqual(["Branch master travels too"]);
    expect(movePreviewParts({ branch: null, detached: true, worktree: false, dirty: 0, origin: false })).toEqual(["The checked-out commit travels too"]);
    expect(movePreviewParts({ branch: null, detached: false, worktree: false, dirty: 0, origin: false })).toEqual(["No branch to carry"]);
    expect(movePreviewParts({ branch: null, detached: false, worktree: false, dirty: 2, origin: false })).toEqual(["No branch to carry", "2 uncommitted files stay behind"]);
  });
});

const moved = (over: Partial<SessionMoveResult>): SessionMoveResult => ({
  sessionId: "t",
  sessionIds: ["t"],
  from: "local",
  to: "env_box",
  cwd: "/srv/work/shop",
  events: 1,
  files: 0,
  transcript: "moved",
  dirty: [],
  dirtyMore: 0,
  checkpointsStayed: false,
  branch: null,
  ...over,
});
const landed = (over: Partial<NonNullable<SessionMoveResult["branch"]>> = {}): NonNullable<SessionMoveResult["branch"]> => ({
  branch: "ios/home",
  head: "0123456789abcdef0123456789abcdef01234567",
  defaultBranch: "master",
  worktree: true,
  mainCheckout: "/Users/me/IdeaProjects/shop",
  transport: "origin",
  pushError: null,
  dirty: [],
  dirtyMore: 0,
  patch: null,
  patchSkipped: null,
  landing: { branch: "ios/home", head: "0123456789abcdef0123456789abcdef01234567", mode: "worktree", cwd: "/srv/work/shop/.claude/worktrees/ios-home", created: true, patch: "none", patchPath: null, note: null },
  ...over,
});

describe("moveNoticeException", () => {
  const n = (result: SessionMoveResult) => moveNoticeException({ result, fromName: "This Mac" });

  it("says nothing when the move did what was asked", () => {
    expect(n(moved({ branch: landed() }))).toBeNull();
    expect(n(moved({ dirty: ["a.ts"], branch: landed({ dirty: ["a.ts"], landing: { ...landed().landing, patch: "applied" } }) }))).toBeNull();
    expect(n(moved({ checkpointsStayed: true, transcript: "missing" }))).toBeNull();
    expect(moveNoticeException({ result: null, fromName: "This Mac" })).toBeNull();
  });

  it("names a patch that did not apply, and where it is", () => {
    const kept = landed({ dirty: ["a.ts"], landing: { ...landed().landing, patch: "kept", patchPath: "/srv/work/shop/.temp-code/moved-changes.patch" } });
    expect(n(moved({ dirty: ["a.ts"], branch: kept }))).toBe("The patch didn't apply; it's at /srv/work/shop/.temp-code/moved-changes.patch");
  });

  it("names a branch that landed somewhere other than asked", () => {
    const diverged = landed({ landing: { ...landed().landing, mode: "checkout", note: "ios/home here has commits of its own; the thread is on it at 0123456789, not abcdef0123" } });
    expect(n(moved({ branch: diverged }))).toBe("Ios/home here has commits of its own; the thread is on it at 0123456789, not abcdef0123");
  });

  it("says the changes stayed when the patch was skipped or the folder is no checkout", () => {
    expect(n(moved({ dirty: ["big.bin"], branch: landed({ dirty: ["big.bin"], patchSkipped: "over 64 MiB" }) }))).toBe("Uncommitted changes stayed on this Mac");
    expect(n(moved({ dirty: ["a.ts"] }))).toBe("Uncommitted changes stayed on this Mac");
  });

  it("says the files and notes stayed when there were any, after anything of the branch", () => {
    expect(n(moved({ filesStayed: true, branch: landed() }))).toBe("Its files and notes stayed on this Mac");
    expect(n(moved({ filesStayed: true, dirty: ["a.ts"] }))).toBe("Uncommitted changes stayed on this Mac");
  });
});
