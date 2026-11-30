import { describe, expect, it } from "vitest";
import { sessionStore } from "./tcserver/store";

/**
 * A Work subagent in its thread's chat place has no tab of its own: App's approval and Stop find it by id
 * (`sessionStore.get`), never among the open tabs (`getSnapshot`), or a Deny from its card and its composer's Stop would
 * reach nothing.
 */
describe("a subagent drawn in its thread's chat place", () => {
  it("is held by id while no tab is open for it", () => {
    sessionStore.adopt({ id: "kid-in-place", parentId: "root", environmentId: "local", status: "waiting", archived: false, workspaceId: "w1", projectId: null, scope: "work", title: "Rate the flights", createdAt: 0, updatedAt: 0 } as never);
    expect(sessionStore.getSnapshot().some((s) => s.id === "kid-in-place")).toBe(false);
    expect(sessionStore.get("kid-in-place")?.id).toBe("kid-in-place");
  });
});
