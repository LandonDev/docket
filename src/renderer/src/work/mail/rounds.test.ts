import { describe, expect, it } from "vitest";
import { roundAuthor, roundChanges, showsRounds, sidesOf, type Round } from "./rounds";

const dana = { name: "Dana Lee", address: "dana@x.test" };
const sam = { name: "Sam Ortiz", address: "sam@x.test" };
const round = (n: number, text: string, extra: Partial<Round> = {}): Round => ({ n, by: "agent:box:t1", at: n * 1000, kind: "write", subject: "Re: tables", to: [dana], cc: [], text, ...extra });

describe("a draft's rounds", () => {
  it("say what a round changed against the one before: words in the body, the subject, and who To and Cc gained and lost", () => {
    const changes = roundChanges(round(1, "Two tables will do."), round(2, "Three tables will do.", { subject: "Re: tables, again", cc: [sam] }));
    expect(changes.body?.map((op) => op.op).sort()).toEqual(expect.arrayContaining(["-", "+"]));
    expect(changes.subject).not.toBeNull();
    expect(changes.to).toBeNull();
    expect(changes.cc).toEqual({ added: [sam], removed: [] });
    // The first round has nothing before it: it is shown as written.
    expect(roundChanges(null, round(1, "x"))).toEqual({ subject: null, body: null, to: null, cc: null, bcc: null, files: null });
  });

  it("name the files and the Bcc a round added and took off, and read a round from before they were kept as unchanged there", () => {
    const plan = { name: "Floor plan.pdf", size: 2048 };
    const changes = roundChanges(round(1, "a", { bcc: [], files: [plan] }), round(2, "a", { bcc: [sam], files: [] }));
    expect(changes.bcc).toEqual({ added: [sam], removed: [] });
    expect(changes.files).toEqual({ added: [], removed: [plan] });
    expect(roundChanges(round(1, "a"), round(2, "a", { bcc: [sam], files: [plan] }))).toMatchObject({ bcc: null, files: null });
  });

  it("name who wrote each: the thread by its title, his restore as You, a key as LifeOS", () => {
    const names = ({ threadId }: { threadId: string }) => (threadId === "t1" ? "Status mail" : null);
    expect(roundAuthor("agent:box:t1", names)).toBe("Status mail");
    expect(roundAuthor("agent:mac:t9", names)).toBe("A thread");
    expect(roundAuthor("owner", names)).toBe("You");
    expect(roundAuthor("lifeos:bot:env", names)).toBe("LifeOS");
  });

  it("are offered once there is something to compare: two rounds, or one he has changed since", () => {
    const one = [round(1, "Two tables.")];
    expect(showsRounds(undefined, null)).toBe(false);
    expect(showsRounds(one, one[0]!)).toBe(false);
    expect(showsRounds(one, { ...one[0]!, text: "Two long tables." })).toBe(true);
    expect(showsRounds([round(2, "b"), round(1, "a")], null)).toBe(true);
  });

  it("compare a picked round with the one before it, and the first round with the draft as it is now", () => {
    const rounds = [round(3, "c"), round(2, "b"), round(1, "a")];
    const live = { ...round(3, "c, his"), n: 0 };
    expect(sidesOf({ round: 2 }, rounds, live)).toMatchObject({ before: { text: "a" }, after: { text: "b" }, round: { n: 2 } });
    expect(sidesOf({ round: 1 }, rounds, live)).toMatchObject({ before: null, round: { n: 1 } });
    expect(sidesOf({ sinceFirst: true }, rounds, live)).toMatchObject({ before: { text: "a" }, after: { text: "c, his" }, round: null });
    expect(sidesOf({ round: 9 }, rounds, live)).toBeNull();
  });
});
