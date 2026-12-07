/**
 * After a pick, the toast follows LifeOS's calendar change in the same words the dialog used: invites only when the
 * pick invited someone (docs/agents/work-meet.md "The report", Pick). LifeOS's row is a fake watch.
 */
import { describe, expect, it } from "vitest";
import type { LifeosSession } from "../shell/lifeos";
import { followPick } from "./data";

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
  const said: [string, string][] = [];
  const say = (how: string) => (words: string) => void said.push([how, words]);
  return { said, load: async () => ({ loading: say("loading"), success: say("success"), error: say("error"), message: say("message") }) as never };
};

const settle = () => new Promise((done) => setTimeout(done, 0));

describe("the toast after a pick", () => {
  it("says invites only when the pick invited someone, while it waits and once it is done", async () => {
    const none = lifeos();
    const quiet = toaster();
    followPick(none.session, "op1", "Spring planning call", 0, quiet.load);
    await settle();
    none.set({ status: "queued" });
    none.set({ status: "done" });
    expect(quiet.said).toEqual([
      ["loading", "Adding Spring planning call"],
      ["success", "Added Spring planning call"],
    ]);

    const some = lifeos();
    const sent = toaster();
    followPick(some.session, "op2", "Spring planning call", 3, sent.load);
    await settle();
    some.set({ status: "done" });
    expect(sent.said).toEqual([
      ["loading", "Sending invites: Spring planning call"],
      ["success", "Invites sent: Spring planning call"],
    ]);
  });
});
