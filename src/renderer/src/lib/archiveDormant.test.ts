import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "./tcserver/types";

const { archive } = vi.hoisted(() => ({ archive: vi.fn(async (_id: string, _archived: boolean) => {}) }));
vi.mock("./tcserver/commands", () => ({ archive }));
const { metas } = vi.hoisted(() => ({ metas: [] as SessionMeta[] }));
vi.mock("./tcserver/store", () => ({ sessionStore: { metas: () => metas } }));

import { archiveDormant } from "./archiveDormant";

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, status: "idle", archived: false, pinned: false, updatedAt: 100, ...extra }) as SessionMeta;

const batch = [
  meta("master", { isMaster: true }),
  meta("done", { masterId: "master", status: "done", updatedAt: 500 }),
  meta("idle", { masterId: "master", updatedAt: 500 }),
  meta("working", { masterId: "master", status: "running" }),
  meta("failed", { masterId: "master", treeCanContinue: true }),
  { ...meta("pinned", { masterId: "master" }), pinned: true },
  meta("on-screen", { masterId: "master" }),
  meta("held-plan", { masterId: "master", threadType: "planning", planPath: "/p/plan.md" }),
  meta("subagent", { parentId: "master" }),
  meta("other", { masterId: "elsewhere" }),
];

afterEach(() => {
  archive.mockClear();
  metas.length = 0;
});

describe("archiveDormant", () => {
  it("sends the master once and leaves member checks to the host", () => {
    metas.push(...batch.slice(0, 3));
    archiveDormant([{ id: "master" }], null);
    expect(archive.mock.calls).toEqual([["master", true, []]]);
  });

  it("never sends the enclosing master of a focused thread", async () => {
    metas.push(...batch, meta("plain"), meta("on-screen-agent", { parentId: "on-screen" }));
    archiveDormant([{ id: "master" }, { id: "plain" }], "on-screen-agent");
    await Promise.resolve();
    expect(archive.mock.calls).toEqual([
      ["plain", true, ["on-screen", "on-screen-agent", "master"]],
    ]);
  });
});
