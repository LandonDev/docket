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
import { startMilestoneBuild, startMilestonePlanning } from "./projectPlan";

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

  // A job's project plan filed under no project (docs/agents/one-docket.md "One set of thread types"): its milestone
  // buttons start job threads all the same; the link and the tick need a project's row, so none is asked for.
  it("a job's plan with no project starts the milestone's thread in the job, in a job's words, and keeps no link", async () => {
    const job = { ...plan, scope: "work", projectId: null, workspaceId: "job", cwd: "/work/job", planPath: "/work/job/.temp-code/plans/project.md" } as unknown as Session;
    const milestone = { index: 2, title: "Venue", done: false, doneWhen: "the room is booked" } as never;
    await startMilestoneBuild(job, milestone);
    await startMilestonePlanning(job, milestone);
    const [[build, did], [planning, planned]] = calls.starts as [[Record<string, unknown>, string], [Record<string, unknown>, string]];
    expect(build).toMatchObject({ threadType: "implementation", workspaceId: "job", projectId: null, goal: "the room is booked" });
    expect(build).not.toHaveProperty("planPath");
    // The window names no scope: the host stamps the thread by its workspace.
    expect(build).not.toHaveProperty("scope");
    expect(did).toContain('Do milestone 2 of the project plan at /work/job/.temp-code/plans/project.md: "Venue"');
    expect(planning).toMatchObject({ threadType: "planning", workspaceId: "job", projectId: null });
    expect(planned).toContain("the steps a thread will work through");
    expect(calls.links).toEqual([]);
  });

  it("a Work Chat's plan starts its milestone's thread as a Work Chat: it asks for Work, having no workspace to be stamped by", async () => {
    const chat = { ...plan, scope: "work", projectId: null, workspaceId: null, cwd: "/work/Chats", planPath: "/work/Chats/.temp-code/plans/project-pp.md" } as unknown as Session;
    await startMilestoneBuild(chat, { index: 1, title: "Draft", done: false } as never);
    expect(calls.starts[0]![0]).toMatchObject({ threadType: "implementation", scope: "work", workspaceId: null, projectId: null });
    expect(calls.links).toEqual([]);
    // a job's plan names its workspace and no scope: the host stamps by the workspace
    await startMilestoneBuild({ ...chat, workspaceId: "job" } as unknown as Session, { index: 1, title: "Draft", done: false } as never);
    expect(calls.starts[1]![0]).not.toHaveProperty("scope");
  });

  it("a code plan with no project still starts nothing", async () => {
    const loose = { ...plan, projectId: null } as unknown as Session;
    await expect(startMilestoneBuild(loose, { index: 1, title: "x", done: false } as never)).rejects.toThrow("no file or project");
    await expect(startMilestonePlanning(loose, { index: 1, title: "x", done: false } as never)).rejects.toThrow("no file or project");
    expect(calls.starts).toEqual([]);
  });
});
