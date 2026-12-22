import { expect, it } from "vitest";
import { registerWorkspacePolicy, repoThreadWords, type WorkspacePolicy } from "./workspacePolicy";

it("names a task's start in a repo without a kind of thread where a layout registers a policy, and keeps the classic words where none does", () => {
  expect(repoThreadWords()).toEqual({ item: "Open a code thread…", title: "Open a code thread" });
  const drop = registerWorkspacePolicy({} as WorkspacePolicy);
  expect(repoThreadWords()).toEqual({ item: "Start a thread in a repo…", title: "Start a thread in a repo" });
  expect(JSON.stringify(repoThreadWords())).not.toMatch(/code thread|Work thread|project thread/i);
  drop();
  expect(repoThreadWords().item).toBe("Open a code thread…");
});
