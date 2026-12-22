import { describe, expect, it } from "vitest";
import type { ProjectMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { jobOf, jobWorkspaceIdOf } from "./threadJob";

const JOB = { id: "ws_unify", environmentId: "box", sector: "unify" } as WorkspaceMeta;
const OTHER = { id: "ws_ref", environmentId: "box", sector: "ref" } as WorkspaceMeta;
const PROJECT = { id: "p1", environmentId: "box", workspaceId: "ws_unify" } as ProjectMeta;

describe("the job a thread works in", () => {
  it("is its project's workspace for a thread filed under one of the job's projects, whose row names no workspace", () => {
    expect(jobOf({ environmentId: "box", projectId: "p1", workspaceId: null }, [PROJECT], [OTHER, JOB])).toBe(JOB);
  });

  it("is its own workspace with no project, and none for a Work Chat", () => {
    expect(jobOf({ environmentId: "box", projectId: null, workspaceId: "ws_ref" }, [PROJECT], [OTHER, JOB])).toBe(OTHER);
    expect(jobOf({ environmentId: "box", projectId: null, workspaceId: null }, [PROJECT], [OTHER, JOB])).toBeUndefined();
  });

  it("is the job itself for its thread in a repo, whose row and project name the repo's workspace", () => {
    const repo = { id: "p2", environmentId: "box", workspaceId: "ws_code" } as ProjectMeta;
    const linkFrom = { host: "h", workspaceId: "ws_unify", by: "thread" as const, projectSector: "unify" };
    const thread = { environmentId: "box", projectId: "p2", workspaceId: null, linkFrom };
    expect(jobOf(thread, [repo], [OTHER, JOB])).toBe(JOB);
    expect(jobWorkspaceIdOf(thread, [repo])).toBe("ws_unify");
    // Only a thread that carries the job: an older mark and one he started himself from the job stay the repo's.
    expect(jobWorkspaceIdOf({ ...thread, linkFrom: { ...linkFrom, projectSector: undefined } }, [repo])).toBe("ws_code");
    expect(jobWorkspaceIdOf({ ...thread, linkFrom: { ...linkFrom, by: "owner" } }, [repo])).toBe("ws_code");
    // A Work thread started across a link is its own job's, whatever its mark names.
    expect(jobWorkspaceIdOf({ environmentId: "box", projectId: null, workspaceId: "ws_ref", scope: "work", linkFrom }, [repo])).toBe("ws_ref");
  });

  it("never takes another computer's project or workspace of the same id", () => {
    const far = { ...PROJECT, environmentId: "mac", workspaceId: "ws_ref" };
    expect(jobOf({ environmentId: "box", projectId: "p1", workspaceId: null }, [far], [JOB])).toBeUndefined();
    expect(jobOf({ environmentId: "mac", projectId: null, workspaceId: "ws_unify" }, [], [JOB])).toBeUndefined();
  });
});
