import { describe, expect, it } from "vitest";
import { carriesJob } from "@shared/work/sessionScope";
import { isJobThread, isWorkSession, isWorkThread, isWorkWorkspace } from "./workRow";

describe("workRow", () => {
  const workspaces = [
    { id: "job", kind: "work" },
    { id: "repo", kind: "code" },
    { id: "old" },
  ];

  it("reads Work from the row alone", () => {
    expect(isWorkThread({ scope: "work" })).toBe(true);
    expect(isWorkThread({ scope: "code" })).toBe(false);
    expect(isWorkThread({})).toBe(false);
    expect(isWorkThread(null)).toBe(false);
    expect(isWorkWorkspace({ kind: "work" })).toBe(true);
    expect(isWorkWorkspace({ kind: "code" })).toBe(false);
    expect(isWorkWorkspace(undefined)).toBe(false);
  });

  it("a job's thread in a repo carries the job, and is no Work row", () => {
    const mark = { host: "h", workspaceId: "job", by: "thread" as const };
    expect(isJobThread({ scope: "work" })).toBe(true);
    expect(isJobThread({ linkFrom: { ...mark, projectSector: "purdue" } })).toBe(true);
    expect(isWorkThread({ linkFrom: { ...mark, projectSector: "purdue" } } as never)).toBe(false);
    expect(isJobThread({ linkFrom: mark })).toBe(false);
    expect(isJobThread({ linkFrom: { ...mark, by: "owner" } })).toBe(false);
    expect(isJobThread(null)).toBe(false);
    // The host's own rule, which this file may not import: the two answer alike.
    for (const row of [{ scope: "work" as const }, {}, { linkFrom: mark }, { linkFrom: { ...mark, projectSector: "purdue" } }, { linkFrom: { ...mark, by: "owner", projectSector: "purdue" } }])
      expect(isJobThread(row)).toBe(carriesJob(row));
  });

  it("a draft in a Work workspace is Work before the host stamps it; a code workspace's is not", () => {
    expect(isWorkSession({ workspaceId: "job" }, workspaces)).toBe(true);
    expect(isWorkSession({ scope: "work", workspaceId: null }, workspaces)).toBe(true);
    expect(isWorkSession({ workspaceId: "repo" }, workspaces)).toBe(false);
    expect(isWorkSession({ workspaceId: "old" }, workspaces)).toBe(false);
    expect(isWorkSession({ workspaceId: "gone" }, workspaces)).toBe(false);
    expect(isWorkSession({}, workspaces)).toBe(false);
  });
});
