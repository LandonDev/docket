import { afterEach, describe, expect, it } from "vitest";
import { chipLine } from "./chips";
import { openWorkView, workViewNow } from "../../lib/workSwitch";
import { openerOf } from "./SentChips";
import { sentChipsOf } from "./sentChipsOf";

/** A poll's or a booking page's chip: its line for the model, and a press in the transcript opening Scheduling on it. */
const poll = {
  kind: "meet" as const,
  label: "Spring planning",
  ref: { at: "work" as const, pillar: "meet" as const, id: "poll:p1" },
  excerpt: "The poll “Spring planning”, open.\nIts public address: https://meet.landonhale.com/p/AbCd\nRead it with meet_report, poll p1.",
};

describe("a meet chip", () => {
  const at = { environmentId: "box", sessionId: "t1", workspaceId: "ws" };
  afterEach(() => openWorkView(null));

  it("reads as its kind, his title and its address, with the tool that reads it", () => {
    expect(chipLine(poll)).toBe(
      "About this poll or booking page: Spring planning (Work meet poll:p1)\n> The poll “Spring planning”, open.\n> Its public address: https://meet.landonhale.com/p/AbCd\n> Read it with meet_report, poll p1.",
    );
  });

  it("is read back from a sent message as a meet chip", () => {
    expect(sentChipsOf(`${chipLine(poll)}\n\nDraft the invite`).chips).toEqual([{ noun: "poll or booking page", label: "Spring planning", ref: "Work meet poll:p1" }]);
  });

  it("opens Scheduling in the thread's job on the poll or the page it names, as the search hit does", () => {
    void openerOf({ noun: "poll or booking page", label: "Spring planning", ref: "Work meet poll:p1" } as never, at)!();
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "scheduling", at: "poll:p1" });
    void openerOf({ noun: "poll or booking page", label: "Office hours", ref: "Work meet page:g1" } as never, at)!();
    expect(workViewNow()).toMatchObject({ view: "scheduling", at: "page:g1" });
    expect(openerOf({ noun: "poll or booking page", label: "Office hours", ref: "Work meet page:g1" } as never, { ...at, workspaceId: null })).toBeNull();
  });
});
