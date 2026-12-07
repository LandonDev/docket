import { describe, expect, it } from "vitest";
import { planSuccessorDraft, successorDraftKey, successorPickOf } from "./successorDraft";
import { draftPicks, sessionFromDraft } from "./projectDrafts";
import type { Session } from "./session";

describe("successorPickOf", () => {
  it("says only what was unticked, and an empty folder stays in the old one", () => {
    expect(successorPickOf("m", { folder: " Update 40 ", rules: true, steps: true, notes: true })).toEqual({ fromId: "m", folder: "Update 40" });
    expect(successorPickOf("m", { folder: "  ", rules: false, steps: true, notes: false })).toEqual({ fromId: "m", rules: false, notes: false });
    expect(successorPickOf("m", { folder: null, rules: true, steps: false, notes: true })).toEqual({ fromId: "m", steps: false });
  });
});

describe("a successor draft's record", () => {
  it("keeps the pick across a rebuild, with the Master pick and the title", () => {
    const pick = { fromId: "m", folder: "Update 40" };
    const session = { id: "d", environmentId: "local", projectId: "p", workspaceId: "w", cwd: "/p", harness: "claude", model: "claude-opus-5-5", modelSettings: {}, runtimeMode: "edits", threadType: "chat", draftMaster: true, draftTitle: "Update 40 Master", draftSuccessor: pick, blocks: [] } as unknown as Session;
    const record = { ...draftPicks(session), segments: [], attachments: [], seenAt: 1 };
    expect(record).toMatchObject({ master: true, successor: pick, title: "Update 40 Master" });
    expect(sessionFromDraft(record as never, null)).toMatchObject({ draftMaster: true, draftSuccessor: pick, draftTitle: "Update 40 Master" });
  });
});

describe("the successor's own draft", () => {
  it("lives under the project's key and the master it follows, never the project's own draft", () => {
    expect(successorDraftKey("local:p1", "m39")).toBe("local:p1#successor:m39");
  });
  it("is focused where a pane shows it, rebuilt when kept unsent, else seeded", () => {
    const inPane = (id: string) => id === "shown";
    const sent = (id: string) => id === "sent";
    expect(planSuccessorDraft({ recordId: "shown", sent, inPane })).toBe("focus");
    expect(planSuccessorDraft({ recordId: "kept", sent, inPane })).toBe("rebuild");
    expect(planSuccessorDraft({ recordId: "sent", sent, inPane })).toBe("seed");
    expect(planSuccessorDraft({ recordId: undefined, sent, inPane })).toBe("seed");
  });
});
