import { describe, expect, it } from "vitest";
import type { ProjectMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { jobOf } from "./threadJob";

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

  it("never takes another computer's project or workspace of the same id", () => {
    const far = { ...PROJECT, environmentId: "mac", workspaceId: "ws_ref" };
    expect(jobOf({ environmentId: "box", projectId: "p1", workspaceId: null }, [far], [JOB])).toBeUndefined();
    expect(jobOf({ environmentId: "mac", projectId: null, workspaceId: "ws_unify" }, [], [JOB])).toBeUndefined();
  });
});
