import { afterEach, describe, expect, it } from "vitest";
import { asksOut, forgetAsks, joinAsk } from "./joinAsk";

/** An ask the test answers by hand, counting what was sent. */
function host() {
  const sent: { resolve(value: unknown): void; reject(err: unknown): void }[] = [];
  const ask = () => new Promise<unknown>((resolve, reject) => sent.push({ resolve, reject }));
  return { sent, ask };
}

afterEach(forgetAsks);

describe("joinAsk", () => {
  it("sends identical asks in flight once, and both hear the one answer", async () => {
    const { sent, ask } = host();
    const a = joinAsk("box", "work.money.sums", { from: "2026-11-23", to: "2026-11-29" }, ask);
    const b = joinAsk("box", "work.money.sums", { from: "2026-11-23", to: "2026-11-29" }, ask);
    expect(sent).toHaveLength(1);
    sent[0]!.resolve({ rows: [] });
    expect(await a).toEqual({ rows: [] });
    expect(await b).toEqual({ rows: [] });
  });

  it("sends asks that differ by host, method or arguments", () => {
    const { sent, ask } = host();
    joinAsk("box", "work.money.sums", { from: 1 }, ask);
    joinAsk("mac", "work.money.sums", { from: 1 }, ask);
    joinAsk("box", "work.money.owed", { from: 1 }, ask);
    joinAsk("box", "work.money.sums", { from: 2 }, ask);
    expect(sent).toHaveLength(4);
  });

  it("keeps nothing past the answer: the next ask after it is sent, after a failure too", async () => {
    const { sent, ask } = host();
    const first = joinAsk("box", "work.lifeos.jwt", {}, ask);
    sent[0]!.resolve("jwt-1");
    await first;
    expect(asksOut()).toBe(0);
    const second = joinAsk("box", "work.lifeos.jwt", {}, ask);
    expect(sent).toHaveLength(2);
    sent[1]!.reject(new Error("no answer in 15 s"));
    await expect(second).rejects.toThrow("no answer");
    void joinAsk("box", "work.lifeos.jwt", {}, ask);
    expect(sent).toHaveLength(3);
  });

  it("sends a fresh ask while one is out, and later asks join the fresh one", async () => {
    const { sent, ask } = host();
    const before = joinAsk("box", "work.money.sums", {}, ask);
    const after = joinAsk("box", "work.money.sums", {}, ask, true);
    const later = joinAsk("box", "work.money.sums", {}, ask);
    expect(sent).toHaveLength(2);
    sent[0]!.resolve("old");
    sent[1]!.resolve("new");
    expect(await before).toBe("old");
    expect(await after).toBe("new");
    expect(await later).toBe("new");
    expect(asksOut()).toBe(0);
  });

  it("an ask that throws as it is made is a failed ask, never kept", async () => {
    await expect(
      joinAsk("box", "x", {}, () => {
        throw new Error("no link");
      }),
    ).rejects.toThrow("no link");
    expect(asksOut()).toBe(0);
  });
});
