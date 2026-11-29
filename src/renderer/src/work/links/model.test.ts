import { describe, expect, it } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { codeOfJob, codeToOffer, jobsOfCode, jobsToOffer, matching } from "./model";

const row = (o: Partial<WorkspaceLink>): WorkspaceLink => ({
  id: "r",
  workHost: "box",
  workWorkspaceId: "job",
  workName: "Purdue",
  workSector: "purdue",
  codeHost: "box",
  codeWorkspaceId: "site",
  codeLinkId: "L1",
  codeName: "Site",
  madeAt: 1,
  ...o,
});

describe("workspace links in the window", () => {
  it("a job lists its code workspaces in the order he linked them", () => {
    const rows = [row({ id: "b", codeWorkspaceId: "api", codeName: "Api", codeLinkId: null, madeAt: 5 }), row({ id: "a" }), row({ id: "c", workWorkspaceId: "other" })];
    expect(codeOfJob(rows, { host: "box", workspaceId: "job" }).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("a code workspace lists each job once, its copy on another host by its link id", () => {
    const rows = [row({ id: "a" }), row({ id: "b", workWorkspaceId: "cosmic", workName: "Cosmic", madeAt: 2 })];
    expect(jobsOfCode(rows, { host: "mac", workspaceId: "mac-site", linkId: "L1" }).map((r) => r.workName)).toEqual(["Purdue", "Cosmic"]);
    expect(jobsOfCode(rows, { host: "mac", workspaceId: "other", linkId: "L9" })).toEqual([]);
  });

  it("the picker offers only what is not linked yet, and finds by name", () => {
    const linked = [row({})];
    const code = [
      { host: "mac", workspaceId: "mac-site", linkId: "L1", name: "Site" },
      { host: "box", workspaceId: "api", linkId: null, name: "Api" },
    ];
    expect(codeToOffer(code, linked).map((c) => c.name)).toEqual(["Api"]);
    const jobs = [
      { host: "box", workspaceId: "job", name: "Purdue" },
      { host: "box", workspaceId: "cosmic", name: "Cosmic" },
    ];
    expect(jobsToOffer(jobs, linked).map((j) => j.name)).toEqual(["Cosmic"]);
    expect(matching(jobs, " cos ").map((j) => j.name)).toEqual(["Cosmic"]);
    expect(matching(jobs, "")).toHaveLength(2);
  });
});

describe("a job's computer the pull could not reach", () => {
  it("is one plain line naming it", async () => {
    const { unreachedWords } = await import("./LinkSections");
    expect(unreachedWords(["The box"])).toBe("The box did not answer; links made there may not show here yet.");
    expect(unreachedWords(["The box", "PURDUE-LT"])).toBe("The box and PURDUE-LT did not answer; links made there may not show here yet.");
  });
});
