import { afterEach, describe, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { putProjects, readProjects, resetProjectsForTest } from "./store";
import type { JobGroup } from "../../identity";
import type { ProjectList } from "@shared/work/workspaceProjects";

const job = {
  key: "job:alpha",
  kind: "job",
  label: "Alpha",
  home: { environmentId: "env-1", id: "ws-1" },
  copies: [],
} as unknown as JobGroup;

const list: ProjectList = {
  projects: [],
  repos: [],
  looseThreads: 0,
  host: "env-1",
  sector: "alpha",
  revision: "r1",
};

describe("projects/store freshness TTL", () => {
  afterEach(() => {
    resetProjectsForTest();
    vi.restoreAllMocks();
  });

  it("skips redundant mount reads within freshMs while allowing explicit freshMs=0 refreshes", async () => {
    const req = vi.fn().mockResolvedValue(list);
    vi.spyOn(registry, "link").mockReturnValue({ connected: true, request: req } as never);

    await readProjects(job, { freshMs: 30_000 });
    expect(req).toHaveBeenCalledTimes(1);

    // Second read inside freshness window skips the wire.
    await readProjects(job, { freshMs: 30_000 });
    expect(req).toHaveBeenCalledTimes(1);

    // Explicit refresh (freshMs=0, e.g. window focus) still queries the host.
    await readProjects(job, { freshMs: 0 });
    expect(req).toHaveBeenCalledTimes(2);

    // Writing via putProjects refreshes the timestamp too.
    putProjects(job.key, { ...list, revision: "r2" });
    await readProjects(job, { freshMs: 30_000 });
    expect(req).toHaveBeenCalledTimes(2);
  });
});
