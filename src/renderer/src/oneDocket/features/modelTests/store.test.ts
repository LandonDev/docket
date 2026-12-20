import { afterEach, describe, expect, it } from "vitest";
import type { JudgeTask } from "@shared/contract-modelTests";
import type { JudgmentInput } from "@shared/modelTests";
import { rank } from "./judgeKeys";
import { answerWith, changeJudgment, judgeOf, readJudge, reveal } from "./store";

/** A host whose answers wait until the test lets each go, in the order they were asked. */
function slowHost() {
  let saved: JudgmentInput | null = null;
  let revealed = false;
  const waiting: { method: string; go: () => void; fail: (err: Error) => void }[] = [];
  const sets: JudgmentInput[] = [];
  const task = (): JudgeTask => ({
    runId: "r",
    taskId: "t",
    title: "A test",
    kind: "plan",
    brief: "",
    results: [],
    judgment: saved ? { ...saved, runId: "r", taskId: "t", rev: sets.length, at: 0, blind: !revealed, complete: false } : null,
    revisions: sets.length,
    revealed: revealed ? { A: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", workedMs: 60_000, wallMs: 0, tokens: null } } : null,
  });
  answerWith(
    (method, params) =>
      new Promise((resolve, reject) => {
        waiting.push({
          method,
          fail: reject,
          go: () => {
            if (method === "tests.judge.get") return resolve(task());
            if (method === "tests.judge.set") {
              saved = params.judgment as JudgmentInput;
              sets.push(saved);
            }
            if (method === "tests.reveal") revealed = true;
            // The run's lists are read after a write; they do not matter here.
            resolve(method === "tests.run.list" ? { runs: [] } : method === "tests.judge.list" ? { runId: "r", tasks: [], judged: 0, total: 0 } : { ok: true });
          },
        });
      }),
  );
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** Lets the oldest waiting call of `method` answer (or fail). */
  const go = async (method: string, fail?: string) => {
    const i = waiting.findIndex((w) => w.method === method);
    if (i < 0) throw new Error(`nothing waits for ${method}`);
    const [call] = waiting.splice(i, 1);
    if (fail) call!.fail(new Error(fail));
    else call!.go();
    await tick();
  };
  return { go, sets, tick, asked: () => waiting.map((w) => w.method) };
}

afterEach(() => answerWith(null));

describe("a test's writes", () => {
  it("keeps two presses made inside one round trip, in order", async () => {
    const host = slowHost();
    void readJudge("r", "t");
    await host.go("tests.judge.get");
    void changeJudgment("r", "t", (j) => rank(j, "A", 1));
    void changeJudgment("r", "t", (j) => rank(j, "B", 2));
    expect(judgeOf("r", "t")?.judgment?.ranks).toEqual({ A: 1, B: 2 });
    await host.tick();
    // One write at a time: the second waits for the first.
    expect(host.asked()).toEqual(["tests.judge.set"]);
    await host.go("tests.judge.set");
    expect(judgeOf("r", "t")?.judgment?.ranks).toEqual({ A: 1, B: 2 });
    await host.go("tests.judge.set");
    expect(host.sets.map((s) => s.ranks)).toEqual([{ A: 1 }, { A: 1, B: 2 }]);
    // Read again only after the last write.
    await host.go("tests.judge.get");
    expect(judgeOf("r", "t")?.judgment?.ranks).toEqual({ A: 1, B: 2 });
    expect(judgeOf("r", "t")?.revisions).toBe(2);
  });

  it("never lets a read that began before a press replace it", async () => {
    const host = slowHost();
    void readJudge("r", "t");
    await host.go("tests.judge.get");
    void readJudge("r", "t", true);
    void changeJudgment("r", "t", (j) => rank(j, "A", 1));
    await host.tick();
    // The old read answers with no ranks: the press stays.
    await host.go("tests.judge.get");
    expect(judgeOf("r", "t")?.judgment?.ranks).toEqual({ A: 1 });
    await host.go("tests.judge.set");
    await host.go("tests.judge.get");
    expect(judgeOf("r", "t")?.judgment?.ranks).toEqual({ A: 1 });
    expect(judgeOf("r", "t")?.revisions).toBe(1);
  });

  it("reads again after Reveal even with a read in flight", async () => {
    const host = slowHost();
    void readJudge("r", "t");
    await host.go("tests.judge.get");
    void changeJudgment("r", "t", (j) => rank(j, "A", 1));
    await host.tick();
    await host.go("tests.judge.set");
    // The read after the save is still out when he presses Reveal.
    void reveal("r", "t");
    await host.tick();
    await host.go("tests.judge.get");
    expect(judgeOf("r", "t")?.revealed).toBeNull();
    await host.go("tests.reveal");
    await host.go("tests.judge.get");
    expect(judgeOf("r", "t")?.revealed?.A?.model).toBe("claude-opus-5-5");
  });
});
