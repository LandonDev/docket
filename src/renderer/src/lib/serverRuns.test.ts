import { Terminal } from "@xterm/headless";
import { describe, expect, it } from "vitest";
import type { RunOutput, ServerRun } from "@shared/contract-servers";
import { endLine, onlyForward, promptLine, RunReader } from "./serverRuns";

const run = (id: string, over: Partial<ServerRun> = {}): ServerRun => ({ id, serverId: "s", command: `cmd ${id}`, folder: null, sessionId: "t", state: "done", waitId: null, exit: 0, signal: null, error: null, bytes: 2, by: { who: "agent", sessionId: "t" }, startedAt: 1, endedAt: 2, ...over });

function rig(answers: Record<string, (after: number) => RunOutput | Promise<RunOutput>>) {
  const said: string[] = [];
  const reader = new RunReader(async ({ runId, after }) => answers[runId](after), {
    begin: (r) => void said.push(`$${r.id}`),
    text: (r, t) => void said.push(`${r.id}:${t}`),
    end: (r) => void said.push(`${r.id}=${endLine(r)}`),
  }, () => Promise.resolve());
  return { said, reader };
}
const ended = (id: string, text: string, over: Partial<ServerRun> = {}) => (after: number): RunOutput => ({ text: after ? "" : text, next: 2, dropped: 0, run: run(id, over) });
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("the commands of a thread as one console", () => {
  it("reads those that ended in order, each with how it ended", async () => {
    const { said, reader } = rig({ a: ended("a", "aa"), b: ended("b", "bb", { exit: 3 }) });
    reader.set([run("a"), run("b", { exit: 3 })]);
    await settle();
    expect(said).toEqual(["$a", "a:aa", "a=exit 0", "$b", "b:bb", "b=exit 3"]);
    reader.set([run("a"), run("b", { exit: 3 })]);
    await settle();
    expect(said).toHaveLength(6);
  });

  it("follows one that runs without holding up the next", async () => {
    let finish!: (o: RunOutput) => void;
    const going = run("a", { state: "running", exit: null, endedAt: null });
    const { said, reader } = rig({
      a: (after) => (after ? new Promise((r) => (finish = r)) : { text: "1\n", next: 2, dropped: 0, run: going }),
      b: ended("b", "bb"),
    });
    reader.set([going, run("b")]);
    await settle();
    expect(said).toEqual(expect.arrayContaining(["$a", "a:1\n", "$b", "b=exit 0"]));
    expect(said).not.toContain("a=exit 0");
    finish({ text: "2\n", next: 4, dropped: 0, run: run("a", { bytes: 4 }) });
    await settle();
    expect(said.slice(-2)).toEqual(["a:2\n", "a=exit 0"]);
  });

  it("asks again for a command that runs when home drops, and ends one that is gone", async () => {
    let tries = 0;
    const { said, reader } = rig({
      a: () => (tries++ ? { text: "x", next: 2, dropped: 0, run: run("a") } : Promise.reject(new Error("closed"))),
      b: () => Promise.reject(new Error("no such command")),
    });
    reader.set([run("a", { state: "running", exit: null })]);
    await settle();
    reader.set([run("a"), run("b")]);
    await settle();
    expect(said).toEqual(["$a", "a:x", "a=exit 0", "$b", "b=exit 0"]);
  });

  it("starts at the newest, or at the one he asked for", async () => {
    const many = Array.from({ length: 60 }, (_, i) => run(`r${i}`));
    const all = Object.fromEntries(many.map((r) => [r.id, ended(r.id, "")]));
    const newest = rig(all);
    newest.reader.set(many);
    await settle();
    expect(newest.said[0]).toBe("$r20");
    const asked = rig(all);
    asked.reader.set(many, "r5");
    await settle();
    expect(asked.said[0]).toBe("$r5");
  });
});

it("draws the command on the server's prompt, with nothing in it that moves the screen", () => {
  expect(promptLine(run("a", { command: "cat <<X\n\x1b[2Jhi\nX\n", folder: "/srv" }), { user: "deploy", name: "web-1", startIn: null })).toBe("\x1b[32mdeploy@web-1\x1b[0m:\x1b[34m/srv\x1b[0m$ cat <<X\r\n> [2Jhi\r\n> X");
});

it("says how a command ended", () => {
  expect(endLine(run("a", { exit: 137 }))).toBe("exit 137");
  expect(endLine(run("a", { exit: null, signal: "SIGKILL" }))).toBe("ended by SIGKILL");
  expect(endLine(run("a", { state: "stopped", exit: null }))).toBe("stopped");
  expect(endLine(run("a", { state: "stopped", exit: null, error: "It may still run there." }))).toBe("stopped. It may still run there.");
  expect(endLine(run("a", { state: "failed", exit: null, error: "The line dropped." }))).toBe("The line dropped.");
});

it("keeps every command's record whole, whatever a later one prints", async () => {
  const term = new Terminal({ cols: 40, rows: 8, allowProposedApi: true });
  onlyForward(term);
  const write = (text: string): Promise<void> => new Promise((r) => term.write(text, r));
  await write("$ first\r\nkept\r\nexit 0\r\n$ second\r\n");
  // home, clear, another screen, a region, up, back to a kept place, start afresh
  await write("\x1b[H\x1b[2J\x1b[?1049h\x1b[?6h\x1b[1;2r\x1b[?1049l\x1b[9A\x1b[1;1f\x1b7\x1b8\x1bM\x1bc\x1b[2M\x1b[9Tlate");
  await write("\r10%\r\x1b[K\x1b[32m100%\x1b[0m\r\nexit 0\r\n");
  const lines = Array.from({ length: 6 }, (_, y) => term.buffer.active.getLine(y)?.translateToString(true));
  expect(lines).toEqual(["$ first", "kept", "exit 0", "$ second", "100%", "exit 0"]);
});
