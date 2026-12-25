import { Terminal } from "@xterm/headless";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerActor } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { Turns } from "@shared/servers/turns";
import { decodeFrame } from "@shared/servers/wire";
import { FakeLink, FakeSocket, owner } from "../test/fakeServerStream.testkit";
import { streamAddress, TerminalStream } from "./serverStream";

const agent: ServerActor = { who: "agent", sessionId: "thread_1" };

let fake: FakeServers;
const streams: TerminalStream[] = [];
const link = new FakeLink(() => fake);
/** A window: a stream with an xterm to draw on. */
function window_(terminalId: string, drive = true) {
  const s = new TerminalStream({ terminalId, drive }, { link: () => link, socket: (url) => new FakeSocket(fake, url) });
  streams.push(s);
  const make = (): Terminal => new Terminal({ cols: 80, rows: 24, scrollback: 5000, allowProposedApi: true });
  const w = { s, term: make(), writes: 0, show: (_blank?: boolean): void => {}, text: () => "" };
  w.show = (blank = false) => {
    if (blank) w.term = make();
    s.show({ write: (b, done) => (w.writes++, w.term.write(b, done)), resize: (c, r) => w.term.resize(c, r) }, blank);
  };
  w.text = () => {
    const b = w.term.buffer.active;
    return Array.from({ length: b.length }, (_, y) => b.getLine(y)!.translateToString(true)).join("\n").trimEnd();
  };
  w.show();
  return w;
}
const terminal = async (by = owner): Promise<string> => {
  const a = await fake.call({ method: "servers.terminal.open", params: { serverId: "server_a", cols: 80, rows: 24 }, by });
  return "done" in a ? a.done.id : "";
};
const settle = (ms = 200): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const last = (): FakeSocket => FakeSocket.all.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  link.up = true;
  fake = new FakeServers({ state: sampleServers() });
});
afterEach(() => {
  for (const s of streams.splice(0)) s.close();
  vi.useRealTimers();
});

describe("a window's terminal on a server", () => {
  it("dials the stream's own address on the host its link is to", () => {
    expect(streamAddress("wss://home.example/ws?x=1", "stream_1", "a+b")).toBe("wss://home.example/server-stream/stream_1?ticket=a%2Bb");
  });

  it("shows the screen, sends a key the moment it is typed, and says what it drew", async () => {
    const id = await terminal();
    fake.print(id, "hello\n");
    const w = window_(id);
    expect(w.s.read().status).toEqual({ at: "opening" });
    await settle();
    expect(w.s.read()).toMatchObject({ status: { at: "live" }, mine: true, size: { cols: 80, rows: 24 } });
    expect(w.text()).toContain("hello");
    const before = last().sent.length;
    const typed = vi.spyOn(Turns.prototype, "typed");
    w.s.type("e");
    expect(typed).toHaveBeenCalledOnce();
    // in the same turn: no timer, no frame, no other work between
    expect(last().sent[before]).toMatchObject({ type: "input" });
    w.s.type("cho né\r");
    await settle();
    expect(w.text()).toContain("\necho né\nné");
    const drawn = last().sent.filter((f) => f.type === "ack").at(-1);
    const sent = last().got.filter((f) => f.type === "output").at(-1)!;
    expect(drawn).toEqual({ type: "ack", upTo: sent.seq + sent.bytes.length });
  });

  it("on the computer that reaches the server takes the straight road, and home's when that will not open", async () => {
    const id = await terminal();
    const asked: unknown[] = [];
    let nearTicket = (t: string): string => t;
    // home's answer for a server this computer reaches: no ticket of its own
    const home = Object.assign(new FakeLink(() => fake), {
      request: async (method: string, params: { near?: string }) => {
        const a = (await FakeLink.prototype.request.call(link, method, params)) as { stream: string; ticket: string };
        if (method !== "servers.terminal.attach") return a;
        asked.push(params.near);
        return params.near ? { ...a, ticket: "", near: { stream: a.stream, ticket: nearTicket(a.ticket) } } : a;
      },
    });
    const urls: string[] = [];
    const open = (): TerminalStream => {
      const s = new TerminalStream({ terminalId: id, drive: true }, { link: () => home as never, near: () => ({ env: "env_mac", url: "ws://127.0.0.1:4000/ws?token=t" }), socket: (url) => (urls.push(url), new FakeSocket(fake, url)) });
      streams.push(s);
      return s;
    };
    const s = open();
    await settle();
    expect(s.read()).toMatchObject({ status: { at: "live" }, mine: true });
    expect(urls[0]).toMatch(/^ws:\/\/127\.0\.0\.1:4000\/server-stream\/[^?]+\?ticket=[^&]+$/);
    // it stood, so a drop is no reason to leave that road
    last().drop();
    await settle();
    expect(asked).toEqual(["env_mac", "env_mac"]);
    s.close();
    await settle(31_000);
    nearTicket = () => "spent";
    const t = open();
    await settle();
    // the stream that never came holds the keyboard against nobody
    expect(t.read()).toMatchObject({ status: { at: "live" }, mine: true });
    expect(urls.at(-1)).toMatch(/^wss:\/\/home\.example\/server-stream\//);
    expect(asked.slice(2)).toEqual(["env_mac", undefined]);
  });

  it("comes back by itself after a drop, with the same screen, no byte missed or twice, and the keyboard", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    const same = w.term;
    for (let i = 0; i < 5; i++) {
      fake.print(id, `line-${i}\n`);
      await settle(20);
      const writes = w.writes;
      last().drop();
      expect(w.s.read()).toMatchObject({ status: { at: "again" }, mine: true });
      // what the server says while nobody listens
      if (i % 2) fake.print(id, `gone-${i}\n`);
      w.s.type("x");
      await settle(300);
      expect(w.s.read()).toMatchObject({ status: { at: "live" }, mine: true });
      // nothing new: the very screen he had stays, unpainted
      if (!(i % 2)) expect(w.writes - writes).toBeLessThanOrEqual(1);
    }
    expect(FakeSocket.all).toHaveLength(6);
    expect(w.term).toBe(same);
    for (const word of ["line-0", "line-1", "gone-1", "line-2", "line-3", "gone-3", "line-4"]) expect(w.text().split(word)).toHaveLength(2);
    // and what he typed into each gap arrived once
    expect(w.text().match(/x/g)).toHaveLength(5);
  });

  it("notices a link that died in silence, as after a sleep, and takes its own keyboard back from the dead socket", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    const dead = last();
    dead.deaf = true;
    // the computer's own link is back first
    link.open();
    await settle(1_600);
    expect(last()).not.toBe(dead);
    expect(w.s.read()).toMatchObject({ status: { at: "live" }, mine: true });
    w.s.type("pwd\r");
    await settle();
    expect(w.text()).toContain("pwd");
  });

  it("waits for the computer's link, however long, and comes back with it", async () => {
    const w = window_(await terminal());
    await settle();
    link.up = false;
    last().drop();
    await settle(60 * 60_000);
    expect(w.s.read().status).toEqual({ at: "again" });
    link.open();
    await settle(50);
    expect(w.s.read()).toMatchObject({ status: { at: "live" }, mine: true });
  });

  it("waits for the computer that reaches the server when that one is away, and says so at once if it never opened", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    const request = vi.spyOn(link, "request").mockRejectedValue(new Error("servers/unreachable: Could not reach MacBook Pro: it is not connected to Docket."));
    last().drop();
    await settle(30_000);
    expect(w.s.read().status).toEqual({ at: "again" });
    const never = window_(id);
    await settle();
    expect(never.s.read().status).toEqual({ at: "refused", words: "Could not reach MacBook Pro: it is not connected to Docket." });
    request.mockRestore();
    await settle(10_000);
    expect(w.s.read().status).toEqual({ at: "live" });
  });

  it("keeps what is typed between the first screen and the word that he drives, in its order", async () => {
    const terminalId = await terminal();
    const held: (() => void)[] = [];
    // the service's word on who drives comes later than its screen
    class Late extends FakeSocket {
      private hear: FakeSocket["onmessage"] = null;
      constructor(url: string) {
        super(fake, url);
        Object.defineProperty(this, "onmessage", {
          get: () => this.hear && ((e: MessageEvent) => (decodeFrame(new Uint8Array(e.data as ArrayBuffer))?.type === "driver" ? held.push(() => this.hear?.(e)) : this.hear?.(e))),
          set: (fn: FakeSocket["onmessage"]) => (this.hear = fn),
        });
      }
    }
    const s = new TerminalStream({ terminalId, drive: true }, { link: () => link, socket: (url) => new Late(url) });
    streams.push(s);
    // as it opens, and again after a drop, where he drove before
    for (let i = 0; i < 2; i++) {
      s.type("echo one");
      await settle(20);
      expect(s.read().status).toEqual({ at: "live" });
      s.type("\r");
      for (const hear of held.splice(0)) hear();
      await settle();
      for (const hear of held.splice(0)) hear();
      expect(last().sent.flatMap((f) => (f.type === "input" ? [new TextDecoder().decode(f.bytes)] : [])).join("")).toBe("echo one\r");
      last().drop();
    }
  });

  it("does not send what was typed long before the link came back", async () => {
    const w = window_(await terminal());
    await settle();
    link.up = false;
    last().drop();
    w.s.type("rm -rf /\r");
    await settle(20_000);
    link.up = true;
    w.s.check();
    await settle();
    expect(last().sent.filter((f) => f.type === "input")).toEqual([]);
  });

  it("a watcher's keys go nowhere; Take over gives him the keyboard and his size, Hand back gives it to the agent", async () => {
    const id = await terminal(agent);
    const w = window_(id, false);
    w.s.fit(100, 30);
    await settle();
    expect(w.s.read()).toMatchObject({ mine: false, driver: { who: "agent" }, size: { cols: 80 } });
    w.s.type("whoami\r");
    await settle();
    expect(last().sent.filter((f) => f.type === "input" || f.type === "resize")).toEqual([]);
    await w.s.drive(true);
    expect(w.s.read().mine).toBe(true);
    await settle();
    expect(w.s.read().size).toEqual({ cols: 100, rows: 30 });
    expect(w.term.cols).toBe(100);
    w.s.type("pwd\r");
    await settle();
    // only what he typed after it
    expect(w.text()).not.toContain("whoami");
    expect(w.text()).toContain("pwd");
    await w.s.drive(false);
    expect(w.s.read()).toMatchObject({ mine: false, driver: { who: "agent", sessionId: "thread_1" } });
    // the agent has it again, and his size is his alone
    w.s.fit(50, 10);
    await fake.call({ method: "servers.terminal.type", params: { terminalId: id, text: "ls\r" }, by: agent });
    await settle();
    expect(w.s.read().size).toEqual({ cols: 100, rows: 30 });
  });

  it("parses nothing while hidden, and shows a little or a lot that came meanwhile", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    w.s.hide(false);
    const writes = w.writes;
    fake.print(id, "a little\n");
    await settle(1_000);
    expect(w.writes).toBe(writes);
    w.show();
    await settle(50);
    expect(w.text()).toContain("a little");
    expect(last().sent.some((f) => f.type === "redraw")).toBe(false);
    w.s.hide(false);
    for (let i = 0; i < 40; i++) fake.print(id, "y".repeat(9_999) + "\n");
    fake.print(id, "the end\n");
    await settle(1_000);
    expect(w.writes).toBeLessThan(writes + 5);
    w.show();
    await settle(1_000);
    expect(last().sent.filter((f) => f.type === "redraw")).toHaveLength(1);
    expect(w.text().split("the end")).toHaveLength(2);
    // its xterm was let go while hidden: a new one is given the whole screen
    w.s.hide(true);
    w.show(true);
    await settle(1_000);
    expect(w.text()).toContain("the end");
  });

  it("asks for the screen when output is missing, and never draws across the hole", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    last().deaf = true;
    fake.print(id, "lost\n");
    last().deaf = false;
    fake.print(id, "after\n");
    await settle();
    expect(last().sent.some((f) => f.type === "redraw")).toBe(true);
    expect(w.text().split("lost")).toHaveLength(2);
    expect(w.text().split("after")).toHaveLength(2);
  });

  it("says how it ended, and why it would not open", async () => {
    const id = await terminal();
    const w = window_(id);
    await settle();
    w.s.type("exit 2\r");
    await settle();
    expect(w.s.read()).toMatchObject({ status: { at: "ended", end: { code: 2 } }, mine: false });
    await settle(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    const late = window_(id);
    const none = window_("terminal_gone");
    await settle();
    expect(late.s.read().status).toMatchObject({ at: "ended" });
    expect(none.s.read().status).toEqual({ at: "refused", words: "There is no such terminal here now." });
  });
});
