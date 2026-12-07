import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ starts: [] as [Record<string, unknown>, string][], links: [] as unknown[] }));
vi.mock("./tcserver/commands", () => ({
  send: vi.fn(),
  startThread: vi.fn(async (params: Record<string, unknown>, text: string) => {
    calls.starts.push([params, text]);
    return { id: "build-m2" };
  }),
}));
vi.mock("./tcserver/projects", () => ({
  linkOfProject: () => ({ request: async (_method: string, params: unknown) => void calls.links.push(params) }),
}));

import type { Session } from "./session";
import { startMilestoneBuild } from "./projectPlan";

const plan = {
  id: "pp",
  environmentId: "local",
  harness: "claude",
  model: "claude-opus-5-5",
  modelSettings: { effort: "high" },
  projectId: "p1",
  workspaceId: "w1",
  cwd: "/repo",
  planPath: "/repo/.temp-code/plans/project.md",
} as unknown as Session;

beforeEach(() => {
  calls.starts.length = 0;
  calls.links.length = 0;
});

describe("startMilestoneBuild", () => {
  it("starts an implementation thread with no planPath, the milestone's goal and brief, and links it to the milestone", async () => {
    await startMilestoneBuild(plan, { index: 2, title: "API", done: false, doneWhen: "e2e passes" } as never);
    const [params, brief] = calls.starts[0]!;
    expect(params).toMatchObject({ threadType: "implementation", title: "M2 · API", goal: "e2e passes" });
    // A planPath would set the build ticking a ## Tasks list the project plan does not have.
    expect(params).not.toHaveProperty("planPath");
    expect(brief).toContain('Build milestone 2 of the project plan at /repo/.temp-code/plans/project.md: "API"');
    expect(calls.links).toEqual([{ sessionId: "build-m2", projectId: "p1", milestone: 2 }]);
  });
});
