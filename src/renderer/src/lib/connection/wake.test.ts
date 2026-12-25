import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionRegistry, RETURN_MS, WAKE_LINE_MS, localEnvironment } from "./registry";
import { ConnectionLostError } from "./transport";
import { BESIDE_AFTER_MS, BESIDE_STEP_MS, PROBE_METHOD, PROBE_TIMEOUT_MS } from "./supervisor";
import { FakeClock, FakeTransport, flush } from "./testing";
import { WAKE_LOOK_MS, WAKE_SAME_MS, WakeWatch, type Wake } from "./wake";
import type { Environment } from "./types";

/** A computer's clocks over a sleep: the wall runs on, the timers count awake time alone. */
class SleepClock extends FakeClock {
  asleep = 0;
  override now(): number {
    return this.t + this.asleep;
  }
  sleep(ms: number): void {
    this.asleep += ms;
  }
  /** What was started just now sets its timers before the time moves. */
  override async advance(ms: number): Promise<void> {
    await flush();
    await super.advance(ms);
  }
}

const HOUR = 3_600_000;
const box: Environment = { id: "env_box", name: "box", routes: [{ url: "wss://box.example/ws", kind: "tunnel", credential: "key" }], credentialRef: "env_box" };
const far = (id: string): Environment => ({ ...box, id, name: id, via: "env_box" });

type Socket = { id: string; t: FakeTransport; at: number; dead: boolean; beside: boolean };
/** This window, the box and `lanes` computers through it, all open and heard 3 s ago; each host answers `rttMs` later. */
async function world(lanes = 3, rttMs = 60) {
  const clock = new SleepClock();
  const sockets: Socket[] = [];
  const lines: string[] = [];
  const w = {
    clock, sockets, lines, rttMs,
    /** Asks the hosts took and answered, by socket id. */
    asked: [] as string[],
    /** No host answers before this (its loop is blocked). */
    blockedUntil: 0,
    tickets: 0,
    ticket: (async () => undefined) as () => Promise<void>,
  };
  const registry = new ConnectionRegistry({
    clock,
    resolveUrl: async (e, _route, beside) => {
      if (e.id !== "local") {
        w.tickets++;
        await w.ticket();
      }
      return `ws://${e.id}/${beside ? "beside" : ""}`;
    },
    transport: (url) => {
      const t = new FakeTransport(url, "remote");
      const socket: Socket = { id: new URL(url).host, t, at: clock.now(), dead: false, beside: url.endsWith("beside") };
      sockets.push(socket);
      const later = (fn: () => void) => clock.setTimeout(() => { if (!socket.dead && t.state !== "closed") fn(); }, Math.max(w.rttMs, w.blockedUntil - clock.now()));
      const ask = t.request.bind(t);
      t.request = (method, params) => {
        const answer = ask(method, params);
        const row = t.requests.at(-1);
        if (t.state === "open" && row)
          later(() => {
            if (!t.requests.includes(row)) return;
            t.requests.splice(t.requests.indexOf(row), 1);
            w.asked.push(`${socket.id} ${method}`);
            t.receive(10, clock.now());
            row.resolve([]);
          });
        return answer;
      };
      later(() => { t.receive(10, clock.now()); t.answerHello({ environmentId: socket.id === "local" ? "env_me" : socket.id, contract: 3, caps: ["read"] }); });
      return t.asTransport();
    },
  });
  registry.onWakeLine((line) => lines.push(line));
  registry.add(localEnvironment(4000, ""));
  registry.add(box);
  for (let i = 0; i < lanes; i++) registry.add(far(`env_far${i}`));
  await clock.advance(1_000);
  registry.setVisible(true);
  for (const e of registry.environments()) registry.markFresh(e.id, true);
  for (const s of sockets) s.t.receive(1, clock.now());
  await clock.advance(3_000);
  const first = sockets.length;
  w.asked.length = 0;
  w.tickets = 0;
  return {
    ...w, w, registry, first,
    remote: () => sockets.slice(1, first),
    dials: () => sockets.slice(first),
    live: (id: string) => registry.supervisor(id)!.session as unknown as FakeTransport,
  };
}
const slept = (ms = HOUR): Wake => ({ slept: true, sleptMs: ms });
/** ms from `from` to each new dial, by computer. */
const dialled = (h: Awaited<ReturnType<typeof world>>, from: number) => Object.fromEntries(h.dials().map((s) => [s.id, s.at - from]));

describe("a wake on sockets that are gone and say nothing", () => {
  it("the window comes forward: a second dial after 1 s, where the probe alone waited 8 s", async () => {
    const h = await world();
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    const at = h.clock.now();
    h.registry.setVisible(false);
    h.registry.setVisible(true);
    h.registry.probeAll("return");
    h.registry.probeAll("return");
    await h.clock.advance(PROBE_TIMEOUT_MS - 1);
    expect(dialled(h, at)).toEqual({ env_box: 1_000, env_far0: 1_150, env_far1: 1_300, env_far2: 1_450 });
    expect(h.live("env_box").url).toContain("beside");
    expect(h.registry.statusOf("env_far2").transport).toBe("open");
  });

  it("the window was in front all along: the machine's word asks every link, where the heartbeat took 17 s and the far ones 25 s", async () => {
    const before = await world();
    before.clock.sleep(HOUR);
    for (const s of before.remote()) s.dead = true;
    const was = before.clock.now();
    await before.clock.advance(30_000);
    expect(dialled(before, was)).toEqual({ env_box: 17_000, env_far0: 25_000, env_far1: 25_000, env_far2: 25_000 });

    const h = await world();
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    const at = h.clock.now();
    h.registry.wake(slept());
    await h.clock.advance(5_000);
    expect(dialled(h, at)).toEqual({ env_box: 1_000, env_far0: 1_150, env_far1: 1_300, env_far2: 1_450 });
    expect(h.lines).toEqual(["wake asleep=3600s box=redialled:1120 far=redialled:1270,redialled:1420,redialled:1570"]);
  });

  it("with the network away at first, nothing is dialled until it is back", async () => {
    const h = await world();
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    const at = h.clock.now();
    h.registry.setOnline(false);
    h.registry.wake(slept());
    await h.clock.advance(3_000);
    expect(h.dials()).toHaveLength(0);
    h.registry.setOnline(true);
    await h.clock.advance(1_000);
    for (const ms of Object.values(dialled(h, at))) expect(ms).toBeLessThanOrEqual(3_250);
    expect(h.dials()).toHaveLength(4);
  });

  it("a dial that dies before it reaches the host is tried again; one that reached it is the only one", async () => {
    const h = await world(0);
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    let fails = 1;
    h.w.ticket = async () => { if (fails-- > 0) throw new Error("unavailable: no route"); };
    h.registry.wake(slept());
    await h.clock.advance(7_000);
    expect(h.w.tickets).toBe(2);
    expect(h.dials()).toHaveLength(1);
    expect(h.live("env_box")).toBe(h.dials()[0].t);
  });

  it("in front again after 60 s hidden or in the back it dials beside; after a quicker switch it keeps the 8 s", async () => {
    for (const way of ["blur", "hide"] as const)
      for (const [away, first] of [[RETURN_MS - 1_000, PROBE_TIMEOUT_MS], [RETURN_MS, BESIDE_AFTER_MS]] as const) {
        const h = await world(0);
        const doc = Object.assign(new EventTarget(), { visibilityState: "visible", focused: true, hasFocus: () => doc.focused });
        const win = Object.assign(new EventTarget(), { document: doc });
        const off = h.registry.installWindowHooks(win as unknown as Window);
        const go = (inFront: boolean) => {
          if (way === "hide") doc.visibilityState = inFront ? "visible" : "hidden";
          doc.focused = inFront;
          if (way === "hide") doc.dispatchEvent(new Event("visibilitychange"));
          win.dispatchEvent(new Event(inFront ? "focus" : "blur"));
        };
        go(false);
        await h.clock.advance(1_000);
        // In the back it still beats; the last frame came as it left, so the beat is not what finds the loss.
        h.registry.setVisible(false);
        await h.clock.advance(away - 1_000);
        h.remote()[0].dead = true;
        const at = h.clock.now();
        go(true);
        await h.clock.advance(PROBE_TIMEOUT_MS + 100);
        expect([way, away, dialled(h, at)]).toEqual([way, away, { env_box: first }]);
        off();
      }
  });

  it("focus moving into a frame of the window's own is no leaving", async () => {
    const h = await world(0);
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => true });
    const win = Object.assign(new EventTarget(), { document: doc });
    const off = h.registry.installWindowHooks(win as unknown as Window);
    win.dispatchEvent(new Event("blur"));
    await h.clock.advance(1_000);
    h.registry.setVisible(false);
    await h.clock.advance(RETURN_MS);
    h.remote()[0].dead = true;
    win.dispatchEvent(new Event("focus"));
    await h.clock.advance(PROBE_TIMEOUT_MS - 1);
    expect(h.dials()).toHaveLength(0);
    off();
  });

  it("a busy host never sees a second socket from quick switches between apps", async () => {
    const h = await world(5, 300);
    for (let i = 0; i < 20; i++) {
      h.w.blockedUntil = h.clock.now() + 3_000;
      h.registry.probeAll("foreground");
      await h.clock.advance(12_000);
    }
    expect(h.dials()).toHaveLength(0);
    for (const s of h.remote()) expect(s.t.state).toBe("open");
  });

  it("other probes keep the 8 s alone", async () => {
    const h = await world(0);
    h.remote()[0].dead = true;
    h.clock.sleep(HOUR);
    const at = h.clock.now();
    h.registry.probeAll("online");
    await h.clock.advance(PROBE_TIMEOUT_MS + 100);
    expect(dialled(h, at)).toEqual({ env_box: PROBE_TIMEOUT_MS });
  });
});

describe("a wake on links that are up", () => {
  it("each answers one ask and nothing is dialled; this machine's own server never gets a second socket", async () => {
    const h = await world();
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    h.registry.probeAll("foreground");
    await h.clock.advance(10_000);
    expect(h.dials()).toHaveLength(0);
    expect(h.asked.filter((a) => a.endsWith(PROBE_METHOD))).toEqual(["local", "env_box", "env_far0", "env_far1", "env_far2"].map((id) => `${id} ${PROBE_METHOD}`));
    expect(h.lines).toEqual(["wake asleep=3600s box=alive:60 far=alive:60,alive:60,alive:60"]);
    const own = await world(0);
    own.sockets[0].dead = true;
    own.registry.wake(slept());
    await own.clock.advance(PROBE_TIMEOUT_MS - 1);
    expect(own.dials()).toHaveLength(0);
  });

  it("300 ms away, no link loses its socket", async () => {
    const h = await world(5, 300);
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    await h.clock.advance(10_000);
    expect(h.dials()).toHaveLength(0);
    for (const s of h.remote()) expect(s.t.state).toBe("open");
  });

  it("a host blocked for 2 s gets one more dial a link and every link keeps its first socket", async () => {
    const h = await world(5, 300);
    h.clock.sleep(HOUR);
    h.w.blockedUntil = h.clock.now() + 2_000;
    h.registry.wake(slept());
    await h.clock.advance(20_000);
    expect(h.dials().map((s) => s.id).sort()).toEqual(["env_box", "env_far0", "env_far1", "env_far2", "env_far3", "env_far4"]);
    for (const s of h.remote()) expect(s.t.state).toBe("open");
    for (const s of h.dials()) expect(s.t.state).toBe("closed");
    expect(h.lines[0]).toMatch(/^wake asleep=3600s box=alive:2000 far=(alive:2000,?){5}$/);
  });

  it("a host that says its hello before it answers the first ask still keeps the first socket", async () => {
    const h = await world(0, 60);
    const socket = h.remote()[0];
    socket.dead = true;
    h.registry.wake(slept());
    // The host took the first ask, waited on something of its own, and answered it a moment after the new hello.
    await h.clock.advance(BESIDE_AFTER_MS + 70);
    expect(h.dials()[0].t.state).toBe("open");
    socket.t.receive(10, h.clock.now());
    socket.t.requests[0].resolve([]);
    await h.clock.advance(5_000);
    expect(h.live("env_box")).toBe(socket.t);
    expect(h.dials()[0].t.state).toBe("closed");
  });

  it("the window's own stall is no silence: an answer that waited behind it is heard before anything is dialled", async () => {
    const h = await world();
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    await flush();
    const held = h.sockets.map((s) => s.t);
    // Every timer comes due at once, 5 s late, and the frames that came meanwhile are dispatched after them.
    const answers = h.sockets.map((s) => s.t.requests.splice(0));
    await h.clock.stall(5_000);
    expect(h.dials()).toHaveLength(0);
    held.forEach((t, i) => { t.receive(10, h.clock.now()); for (const r of answers[i]) r.resolve([]); });
    await h.clock.advance(5_000);
    expect(h.dials()).toHaveLength(0);
  });
});

describe("one extra dial, spread out, and nothing asked twice", () => {
  it("five computers dial one by one, the box first, once each", async () => {
    const h = await world(4);
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    const at = h.clock.now();
    h.registry.wake(slept());
    h.registry.probeAll("foreground");
    await h.clock.advance(20_000);
    const times = Object.values(dialled(h, at));
    expect(times).toEqual([0, 1, 2, 3, 4].map((n) => BESIDE_AFTER_MS + n * BESIDE_STEP_MS));
    expect(new Set(times).size).toBe(5);
    expect(h.w.tickets).toBe(5);
  });

  it("the old socket is closed only once the new one is the link's, and an ask in flight goes out once more", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 5 });
    try {
      const h = await world(0);
      const link = h.registry.link("env_box")!;
      const old = h.remote()[0];
      old.dead = true;
      const order: string[] = [];
      link.onOpen(() => order.push(`new link, old ${old.t.state}`));
      old.t.onClose(() => order.push("old closed"));
      const read = link.request("session.events", { sessionId: "s" });
      const press = link.request("session.send", { sessionId: "s", text: "hi" }).then(() => "sent", (e: Error) => e);
      h.registry.wake(slept());
      await h.clock.advance(3_000);
      expect(order).toEqual(["new link, old open", "old closed"]);
      expect(await press).toBeInstanceOf(ConnectionLostError);
      await vi.advanceTimersByTimeAsync(1_100);
      await h.clock.advance(1_000);
      await expect(read).resolves.toEqual([]);
      expect(h.asked.filter((a) => a === "env_box session.events")).toHaveLength(1);
      expect(h.asked.filter((a) => a === "env_box session.send")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a second sleep while redialling drops the dial that hangs and makes one new one", async () => {
    const h = await world(0);
    h.clock.sleep(HOUR);
    h.remote()[0].dead = true;
    h.registry.wake(slept());
    h.w.rttMs = 60_000;
    await h.clock.advance(BESIDE_AFTER_MS + 100);
    expect(h.dials()).toHaveLength(1);
    h.dials()[0].dead = true;
    h.clock.sleep(2 * HOUR);
    h.w.rttMs = 60;
    const at = h.clock.now();
    h.registry.wake(slept(2 * HOUR));
    expect(h.dials()[0].t.state).toBe("closed");
    await h.clock.advance(3_000);
    expect(h.dials()).toHaveLength(2);
    expect(h.dials()[1].at - at).toBe(BESIDE_AFTER_MS);
    expect(h.live("env_box")).toBe(h.dials()[1].t);
    expect(h.lines).toEqual(["wake asleep=3600s box=none far=-", "wake asleep=7200s box=redialled:1120 far=-"]);
  });

  it("a second sleep in the middle of a plain reconnect starts it over at once", async () => {
    const h = await world(0);
    h.w.rttMs = 60_000;
    h.remote()[0].t.drop();
    await h.clock.advance(500);
    expect(h.dials()).toHaveLength(1);
    h.w.rttMs = 60;
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    await h.clock.advance(200);
    expect(h.dials()).toHaveLength(2);
    expect(h.live("env_box")).toBe(h.dials()[1].t);
    expect(h.lines).toEqual(["wake asleep=3600s box=reset:60 far=-"]);
  });

  it("Retry pressed on a computer the box says is away: a sleep leaves that dial to end, for the wake makes no other", async () => {
    for (const answers of [true, false]) {
      const h = await world(1);
      const dials = () => h.dials().filter((s) => s.id === "env_far0");
      h.registry.setPaused("env_far0", true);
      h.live("env_far0").drop();
      h.w.rttMs = 2_000;
      h.registry.retry("env_far0");
      await h.clock.advance(500);
      expect(dials()).toHaveLength(1);
      if (!answers) h.w.ticket = async () => { throw new Error("unavailable: away"); };
      h.clock.sleep(HOUR);
      h.registry.wake(slept());
      if (!answers) dials()[0].t.drop();
      await h.clock.advance(3_000);
      expect(dials()).toHaveLength(1);
      expect(h.registry.statusOf("env_far0")).toMatchObject({ transport: answers ? "open" : "reconnecting", nextRetryAt: null });
    }
  });

  it("Retry pressed with no network, then a sleep: the link says offline, and dials once when the network is back", async () => {
    const h = await world(0);
    h.registry.setOnline(false);
    h.remote()[0].t.drop();
    h.w.rttMs = 60_000;
    h.registry.retry("env_box");
    await h.clock.advance(500);
    expect(h.registry.statusOf("env_box").transport).toBe("reconnecting");
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    await h.clock.advance(1_000);
    expect(h.registry.statusOf("env_box").transport).toBe("offline");
    h.w.rttMs = 60;
    h.registry.setOnline(true);
    await h.clock.advance(200);
    expect(h.dials()).toHaveLength(2);
    expect(h.live("env_box")).toBe(h.dials()[1].t);
  });

  it("a socket the far end closes at the wake is dialled by the old way, once", async () => {
    const h = await world(0);
    h.clock.sleep(HOUR);
    h.registry.wake(slept());
    h.remote()[0].t.drop();
    await h.clock.advance(5_000);
    expect(h.dials()).toHaveLength(1);
    expect(h.lines).toEqual(["wake asleep=3600s box=reset:310 far=-"]);
  });

  it("signed out during it: the dial beside is dropped with the link, and a refusal is never tried again", async () => {
    const h = await world(0);
    h.clock.sleep(HOUR);
    h.remote()[0].dead = true;
    let answer!: () => void;
    h.w.ticket = () => new Promise((resolve) => (answer = resolve));
    h.registry.wake(slept());
    await h.clock.advance(BESIDE_AFTER_MS + 100);
    h.registry.remove("env_box");
    answer();
    await h.clock.advance(20_000);
    expect(h.dials()).toHaveLength(0);

    const refused = await world(0);
    refused.clock.sleep(HOUR);
    refused.remote()[0].dead = true;
    refused.w.ticket = async () => { throw new Error("unauthorized: revoked"); };
    refused.registry.wake(slept());
    await refused.clock.advance(60_000);
    expect(refused.dials()).toHaveLength(0);
    // The one beside, and the one the probe's own deadline makes before the link reads signed out.
    expect(refused.w.tickets).toBe(2);
    expect(refused.registry.statusOf("env_box").transport).toBe("unauthorized");
    expect(refused.lines).toEqual(["wake asleep=3600s box=refused:8000 far=-"]);
  });

  it("a link that never comes back is said so after 30 s; an unlock that finds all up says nothing", async () => {
    const h = await world(1);
    h.clock.sleep(HOUR);
    for (const s of h.remote()) s.dead = true;
    h.w.ticket = async () => { throw new Error("unavailable: down"); };
    h.registry.wake(slept());
    await h.clock.advance(WAKE_LINE_MS);
    expect(h.lines).toEqual(["wake asleep=3600s box=none far=none"]);

    const up = await world(1);
    up.registry.wake({ slept: false, sleptMs: null });
    await up.clock.advance(WAKE_LINE_MS);
    // Heard 3 s ago: not even asked.
    expect(up.asked.filter((a) => a.endsWith(PROBE_METHOD) && !a.startsWith("local"))).toEqual([]);
    expect(up.lines).toEqual([]);
  });
});

describe("WakeWatch", () => {
  const clocks = (visible = true) => {
    const c = { wall: 1_000_000, awake: 0, visible, wakes: [] as Wake[], watch: null as unknown as WakeWatch };
    c.watch = new WakeWatch({ onWake: (w) => c.wakes.push(w), visible: () => c.visible, wall: () => c.wall, awake: () => c.awake });
    const run = (ms: number) => { c.wall += ms; c.awake += ms; };
    return Object.assign(c, { run });
  };
  afterEach(() => vi.useRealTimers());

  it("sees a sleep in the wall clock that ran ahead, once, whoever looks first", () => {
    const c = clocks();
    c.run(WAKE_LOOK_MS);
    c.watch.look(true);
    c.wall += HOUR;
    c.watch.notice("resume");
    c.run(WAKE_LOOK_MS);
    c.watch.look(true);
    c.watch.notice("unlock");
    expect(c.wakes).toEqual([{ slept: true, sleptMs: HOUR }, { slept: false, sleptMs: null }]);
  });

  it("takes neither a stall, a background window's slow timers nor a set clock for a sleep", () => {
    const c = clocks();
    c.run(20_000);
    c.watch.look(true);
    c.visible = false;
    c.watch.look();
    c.run(60_000);
    c.watch.look(true);
    c.visible = true;
    c.run(60_000);
    c.watch.look(true);
    c.wall -= HOUR;
    c.watch.look(true);
    expect(c.wakes).toEqual([]);
  });

  it("where both clocks run on through a sleep, a visible window's late timer says it, and a resume with no gap is a wake of unknown length", () => {
    const c = clocks();
    c.run(HOUR + WAKE_LOOK_MS);
    c.watch.look(true);
    expect(c.wakes).toEqual([{ slept: true, sleptMs: HOUR }]);
    c.watch.notice("resume");
    expect(c.wakes).toHaveLength(1);
    c.run(WAKE_SAME_MS);
    c.watch.notice("resume");
    expect(c.wakes[1]).toEqual({ slept: true, sleptMs: null });
  });
});
