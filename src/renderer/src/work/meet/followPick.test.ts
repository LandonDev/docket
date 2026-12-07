/**
 * After a pick, the toast follows LifeOS's calendar change in the same words the dialog used: invites only when the
 * pick invited someone (docs/agents/work-meet.md "The report", Pick). LifeOS's row is a fake watch.
 */
import { describe, expect, it } from "vitest";
import type { LifeosSession } from "../shell/lifeos";
import { followPick } from "./data";
import { pickTold } from "./PickDialog";

/** LifeOS's calendar op as a watch reads it: set it, and every listener hears. */
function lifeos(): { session: LifeosSession; set(row: unknown): void } {
  let row: unknown;
  const listeners = new Set<() => void>();
  const client = { watchQuery: () => ({ onUpdate: (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb)), localQueryResult: () => row }) };
  return {
    session: { client } as unknown as LifeosSession,
    set(next) {
      row = next;
      for (const cb of [...listeners]) cb();
    },
  };
}

const toaster = () => {
  const said: string[][] = [];
  const say = (how: string) => (words: string, o?: { description?: string }) => void said.push(o?.description ? [how, words, o.description] : [how, words]);
  return { said, load: async () => ({ loading: say("loading"), success: say("success"), error: say("error"), message: say("message") }) as never };
};

const settle = () => new Promise((done) => setTimeout(done, 0));

describe("the toast after a pick", () => {
  async function told(moving: boolean, invited: number, end: unknown): Promise<string[][]> {
    const row = lifeos();
    const toast = toaster();
    followPick(row.session, "op1", "Spring planning call", pickTold(moving, invited, "Spring planning call"), toast.load);
    await settle();
    row.set({ status: "queued" });
    row.set(end);
    return toast.said;
  }

  it("says invites only when the pick invited someone, while it waits and once it is done", async () => {
    expect(await told(false, 0, { status: "done" })).toEqual([
      ["loading", "Adding Spring planning call"],
      ["success", "Added Spring planning call"],
    ]);
    expect(await told(false, 3, { status: "done" })).toEqual([
      ["loading", "Sending invites: Spring planning call"],
      ["success", "Invites sent: Spring planning call"],
    ]);
  });

  it("says a move is a move, with no one invited and with some, and in its failure", async () => {
    expect(await told(true, 0, { status: "done" })).toEqual([
      ["loading", "Moving Spring planning call"],
      ["success", "Moved Spring planning call"],
    ]);
    expect(await told(true, 2, { status: "done" })).toEqual([
      ["loading", "Moving Spring planning call"],
      ["success", "Moved Spring planning call. Everyone invited is told."],
    ]);
    expect(await told(true, 0, { status: "failed", error: "The calendar refused the change." })).toEqual([
      ["loading", "Moving Spring planning call"],
      ["error", "Spring planning call was not moved", "The calendar refused the change."],
    ]);
    // A refusal with no reason of its own names the calendar, never Google: the poll may be on Outlook.
    expect(await told(false, 0, { status: "failed" })).toEqual([
      ["loading", "Adding Spring planning call"],
      ["error", "Spring planning call was not added", "The calendar refused it."],
    ]);
  });

  it("says a meeting made without the link its poll asked for, and who a move that invites no one still tells", async () => {
    expect(await told(false, 3, { status: "done", video: "refused" })).toEqual([
      ["loading", "Sending invites: Spring planning call"],
      ["success", "Invites sent: Spring planning call", "The calendar made it without a meeting link."],
    ]);
    expect(pickTold(true, 0, "Kickoff", 2).done).toBe("Moved Kickoff. The 2 guests you removed are told.");
    expect(pickTold(true, 0, "Kickoff", 1).done).toBe("Moved Kickoff. The guest you removed is told.");
    // A move that keeps some guests and removes others says both, as the dialog did.
    expect(pickTold(true, 3, "Kickoff", 2).done).toBe("Moved Kickoff. Everyone invited and the 2 guests you removed are told.");
    expect(pickTold(true, 3, "Kickoff").done).toBe("Moved Kickoff. Everyone invited is told.");
  });

  it("names no calendar it may not be when no answer comes", () => {
    expect(pickTold(false, 0, "Kickoff")).toMatchObject({ queued: "Kickoff is queued in LifeOS", queuedNote: "It shows on Agenda once the calendar has it." });
    expect(pickTold(true, 0, "Kickoff")).toMatchObject({ queued: "The move of Kickoff is queued in LifeOS", queuedNote: "It moves on Agenda once the calendar has it." });
  });
});
