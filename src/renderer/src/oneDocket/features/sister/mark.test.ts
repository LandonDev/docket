/**
 * The Sister tab's sign (mark.tsx `sisterSign`): working while her newest exchange is live, whichever face is in
 * front; an answer unseen only while another face is in front; working first.
 */
import { describe, expect, it } from "vitest";
import type { SisterExchange } from "@shared/contract-sister";
import { live } from "./living";
import { sisterSign } from "./mark";

const ex = (id: number, state: SisterExchange["state"]): SisterExchange => ({ id, state }) as SisterExchange;
const view = (seenTo: number, ...exchanges: SisterExchange[]) => ({ exchanges, seenTo });

describe("the Sister tab's sign", () => {
  it("is working while her newest exchange waits its turn, reads or writes, with her face in front or not", () => {
    for (const state of ["queued", "reading", "answering"] as const) {
      expect(live(ex(1, state))).toBe(true);
      for (const front of [true, false]) expect([state, front, sisterSign(view(0, ex(1, state)), front)]).toEqual([state, front, "working"]);
    }
  });

  it("is unread for a finished answer past his seen mark, and only while another face is in front", () => {
    expect(sisterSign(view(1, ex(1, "done"), ex(2, "done")), false)).toBe("unread");
    expect(sisterSign(view(1, ex(1, "done"), ex(2, "done")), true)).toBeNull();
  });

  it("puts working first: a question still open says so before an older answer unseen", () => {
    expect(sisterSign(view(0, ex(1, "done"), ex(2, "answering")), false)).toBe("working");
  });

  it("is nothing with every answer seen, with none, and for an answer that ended without one", () => {
    expect(sisterSign(view(2, ex(1, "done"), ex(2, "done")), false)).toBeNull();
    expect(sisterSign(view(0), false)).toBeNull();
    for (const state of ["failed", "stopped"] as SisterExchange["state"][]) expect(sisterSign(view(0, ex(1, state)), false)).toBeNull();
  });
});
