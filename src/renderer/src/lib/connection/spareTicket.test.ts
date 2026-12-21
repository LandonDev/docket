import { describe, expect, it } from "vitest";
import { SPARE_MARGIN_MS, SPARE_REFRESH_MS, SpareTicket } from "./spareTicket";
import { FakeClock, FakeTransport, flush } from "./testing";
import type { Transport } from "./transport";

const KEY = { url: "wss://box.example/ws", kind: "tunnel" as const, credential: "key" as const };

function open(): FakeTransport {
  const t = new FakeTransport(KEY.url, "remote");
  t.answerHello();
  return t;
}

describe("SpareTicket", () => {
  it("mints over the live socket while visible and hands the route its URL until it ages out", async () => {
    const clock = new FakeClock();
    const spare = new SpareTicket(clock);
    const live = open();
    spare.setSession(live as unknown as Transport);
    expect(live.pendingMethods()).toEqual([]);
    spare.setVisible(true);
    expect(live.pendingMethods()).toEqual(["remote.ticket"]);
    live.requests.shift()!.resolve({ ticket: "tk1", expiresIn: 30 });
    await flush();
    expect(spare.url(KEY)).toBe(`${KEY.url}?ticket=tk1&spare=1`);
    // No cookie or implicit route takes a key's ticket.
    expect(spare.url({ ...KEY, credential: "cookie" })).toBeNull();
    // Minted again every SPARE_REFRESH_MS while up and visible.
    await clock.advance(SPARE_REFRESH_MS);
    expect(live.pendingMethods()).toEqual(["remote.ticket"]);
    // Unanswered, the first one ages out SPARE_MARGIN_MS before its end.
    await clock.advance(30_000 - SPARE_MARGIN_MS - SPARE_REFRESH_MS + 1);
    expect(spare.url(KEY)).toBeNull();
  });

  it("keeps the spare across a drop, drops it once spent, and ignores a mint answered on an older session", async () => {
    const clock = new FakeClock();
    const spare = new SpareTicket(clock);
    spare.setVisible(true);
    const first = open();
    spare.setSession(first as unknown as Transport);
    first.requests.shift()!.resolve({ ticket: "tk1", expiresIn: 30 });
    await flush();
    const second = open();
    spare.setSession(second as unknown as Transport);
    spare.setSession(null);
    // The second session's mint answers after it went: dropped, the first spare stays for the redial.
    second.requests.shift()!.resolve({ ticket: "tk2", expiresIn: 30 });
    await flush();
    expect(spare.url(KEY)).toContain("ticket=tk1");
    spare.spent();
    expect(spare.url(KEY)).toBeNull();
  });

  it("a host that refuses the mint leaves no spare, and a hidden window mints none", async () => {
    const clock = new FakeClock();
    const spare = new SpareTicket(clock);
    const live = open();
    spare.setSession(live as unknown as Transport);
    await clock.advance(SPARE_REFRESH_MS * 2);
    expect(live.pendingMethods()).toEqual([]);
    spare.setVisible(true);
    live.requests.shift()!.reject(new Error("forbidden: remote.ticket is for a key"));
    await flush();
    expect(spare.url(KEY)).toBeNull();
  });

  it("counts TTL from when the mint was asked, discards already-stale replies, and never closes the live socket", async () => {
    const clock = new FakeClock();
    const spare = new SpareTicket(clock);
    spare.setVisible(true);
    const live = open();
    spare.setSession(live as unknown as Transport);
    // Reply takes 10 s: valid window is 30 s - 5 s margin = 25 s from askedAt, so 15 s left.
    await clock.advance(10_000);
    live.requests.shift()!.resolve({ ticket: "tk_slow", expiresIn: 30 });
    await flush();
    expect(spare.url(KEY)).toBe(`${KEY.url}?ticket=tk_slow&spare=1`);
    await clock.advance(15_001);
    expect(spare.url(KEY)).toBeNull();
    // Reply so slow it is already past its margin when it arrives: discarded, live socket untouched.
    const second = open();
    spare.setSession(second as unknown as Transport);
    await clock.advance(26_000);
    second.requests.shift()!.resolve({ ticket: "tk_expired", expiresIn: 30 });
    await flush();
    expect(spare.url(KEY)).toBeNull();
    expect(second.state).toBe("open");
  });
});
