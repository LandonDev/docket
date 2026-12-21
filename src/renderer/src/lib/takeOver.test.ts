import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComputerTile } from "./computers";
import { computerSessionsStore } from "./computerSessions";
import { TimeoutError } from "./connection/transport";
import { holdDrive, HAND_BACK_AFTER_MS } from "./driveHold";
import { resetScreens, screenTile, screensStore } from "./screens";
import { cancelTakeOver, formatTakeOverError, isTransientTakeOverError, resetTakeOver, runTakeOver, setTakeOverFailed, takeOverFailureLine, takeOverKey, takeOverStore, type TakeOverDeps } from "./takeOver";

afterEach(() => {
  resetTakeOver();
  resetScreens();
  computerSessionsStore.setState({ byHost: {}, serviceByHost: {} });
  vi.useRealTimers();
});

const vmTile = (): ComputerTile => ({
  id: "box\nvm:windows",
  entry: {
    host: "box",
    row: { threadId: "vm:windows", since: 1, lastCallAt: 1, apps: [{ name: "Windows VM", bundleId: null, window: null }], running: null, tier: null, computer: "vm:windows", idle: true },
    previewable: true,
    previewHost: "box",
    previewKey: "vm:windows",
  },
  title: "Windows VM",
  doing: null,
  where: "The box",
  driving: false,
  browser: false,
  pane: "vm:windows",
  shownOn: null,
  computer: "vm:windows",
  idle: true,
});

const screenMini = (): ComputerTile => screenTile("env_mini", "Mac mini", screensStore.getState());

describe("takeOver state machine", () => {
  it("retries transient link drops internally and confirms control once the drive stream is live", async () => {
    const calls: string[] = [];
    let attempts = 0;
    const deps: TakeOverDeps = {
      retryDelaysMs: [0, 0],
      timeoutMs: 2_000,
      async driveRequest(_host, _computer, driver) {
        calls.push(`drive:${driver}`);
        attempts++;
        if (driver === "owner" && attempts < 3) throw new TimeoutError("computer.drive", 30_000);
        computerSessionsStore.setState({
          byHost: {
            box: [{ threadId: "vm:windows", since: 1, lastCallAt: 1, apps: [{ name: "Windows VM", bundleId: null, window: null }], running: null, tier: null, computer: "vm:windows", driver: "owner" }],
          },
        });
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    const res = await runTakeOver(vmTile(), deps);
    expect(res).toEqual({ ok: true });
    expect(attempts).toBe(3);
    expect(calls).toEqual(["drive:owner", "drive:owner", "drive:owner"]);
    expect(takeOverStore.getState().byKey[takeOverKey(vmTile())]).toBeUndefined();
  });

  it("never retries policy refusals and records the plain reason immediately", async () => {
    let attempts = 0;
    const deps: TakeOverDeps = {
      retryDelaysMs: [0, 0],
      timeoutMs: 2_000,
      async driveRequest() {
        attempts++;
        throw new Error("You're using Mac mini right now. Try again after 2 idle minutes, or turn on Allow Take over while I'm using it in Settings on Mac mini.");
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    const res = await runTakeOver(screenMini(), deps);
    expect(res.ok).toBe(false);
    expect(attempts).toBe(1);
    expect(screensStore.getState().driving["env_mini"]).toBeUndefined();
    expect(screensStore.getState().refused["env_mini"]).toBe("In use. Try again after 2 idle minutes, or allow Take over in Settings there");
    expect(takeOverStore.getState().byKey[takeOverKey(screenMini())]).toMatchObject({ status: "failed", reason: "In use. Try again after 2 idle minutes, or allow Take over in Settings there" });
  });

  it("rolls back and reports a plain reason when the drive video channel fails to open (never silently reverts)", async () => {
    const calls: string[] = [];
    const deps: TakeOverDeps = {
      retryDelaysMs: [0],
      timeoutMs: 2_000,
      async driveRequest(_host, _computer, driver) {
        calls.push(driver);
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: false, reason: "Screen Recording is off on that computer." }),
    };
    const res = await runTakeOver(screenMini(), deps);
    expect(res).toEqual({ ok: false, reason: "Screen Recording is off on that computer" });
    expect(calls).toEqual(["owner", "agent"]);
    expect(screensStore.getState().driving["env_mini"]).toBeUndefined();
    expect(screensStore.getState().refused["env_mini"]).toBe("Screen Recording is off on that computer");
  });

  it("says the computer did not hand it over, and hands back, when a granted Take over is never confirmed by the host's row", async () => {
    const calls: string[] = [];
    const deps: TakeOverDeps = {
      retryDelaysMs: [0],
      timeoutMs: 300,
      async driveRequest(_host, _computer, driver) {
        calls.push(driver);
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    const res = await runTakeOver(vmTile(), deps);
    // The link answered, so the words do not tell him to wait for a connection.
    expect(res).toEqual({ ok: false, reason: "The box did not hand it over. Try again" });
    expect(calls).toEqual(["owner", "agent"]);
    expect(takeOverStore.getState().byKey[takeOverKey(vmTile())]).toMatchObject({ status: "failed", reason: "The box did not hand it over. Try again" });
  });

  it("ends without a word and without a rollback when he hands back while the press is still in flight", async () => {
    const calls: string[] = [];
    let release: (v: { ok: false; reason: string }) => void = () => undefined;
    const deps: TakeOverDeps = {
      retryDelaysMs: [0],
      timeoutMs: 2_000,
      async driveRequest(_host, _computer, driver) {
        calls.push(driver);
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: () => new Promise((resolve) => (release = resolve)),
    };
    const key = takeOverKey(screenMini());
    const press = runTakeOver(screenMini(), deps);
    await vi.waitFor(() => expect(calls).toEqual(["owner"]));
    await new Promise((r) => setTimeout(r, 0));
    // his Hand back (lib/computers.ts handBack) replaces the press; the stream wait then fails late
    cancelTakeOver(key);
    release({ ok: false, reason: "The picture did not start in time." });
    expect(await press).toEqual({ ok: false, reason: "", superseded: true });
    expect(calls).toEqual(["owner"]);
    expect(takeOverStore.getState().byKey[key]).toBeUndefined();
    expect(screensStore.getState().refused["env_mini"]).toBeUndefined();
  });

  it("cancels a pending auto-hand-back timer when Take over starts", async () => {
    vi.useFakeTimers();
    const key = takeOverKey(screenMini());
    const handed = vi.fn(async () => undefined);
    const release = holdDrive(key, handed);
    release(true);
    vi.advanceTimersByTime(HAND_BACK_AFTER_MS - 100);
    expect(handed).not.toHaveBeenCalled();

    const deps: TakeOverDeps = {
      retryDelaysMs: [],
      timeoutMs: 2_000,
      driveRequest: async () => undefined,
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    const res = await runTakeOver(screenMini(), deps);
    expect(res).toEqual({ ok: true });
    vi.advanceTimersByTime(HAND_BACK_AFTER_MS * 2);
    expect(handed).not.toHaveBeenCalled();
  });

  it("classifies transient vs policy errors accurately and words failures once through workErrorWords without leaking internals", async () => {
    expect(isTransientTakeOverError(new TimeoutError("computer.drive", 30_000))).toBe(true);
    expect(isTransientTakeOverError(new Error("unavailable: mac-env did not answer"))).toBe(true);
    expect(isTransientTakeOverError(new Error("refused: unknown method video.drive"))).toBe(false);
    expect(isTransientTakeOverError(new Error("exhausted: The computer did not answer. Try again once it is back."))).toBe(false);
    expect(await formatTakeOverError(new Error("exhausted: The computer did not answer. Try again once it is back."), screenMini())).toBe("Mac mini did not answer. Try again once it is connected");
    expect(await formatTakeOverError(new Error("Cannot read properties of undefined (reading 'drive')"), vmTile())).toBe("Couldn't take over. Try again");
    expect(isTransientTakeOverError(new Error("forbidden: a managed computer's window does not take over a computer"))).toBe(false);
    expect(isTransientTakeOverError(new Error("Mac mini is locked. Its screen can't be unlocked from the picture."))).toBe(false);
    expect(takeOverFailureLine(new Error("TypeError at /srv/agents/out/main.js:42"), vmTile())).toBe("Couldn't take over. Try again");
  });

  it("enforces the deadline on a hung driveRequest and rolls back on the host so a late grant cannot linger", async () => {
    const calls: Array<{ driver: string; timeoutMs?: number }> = [];
    const deps: TakeOverDeps = {
      retryDelaysMs: [],
      timeoutMs: 80,
      async driveRequest(_host, _computer, driver, timeoutMs) {
        calls.push({ driver, timeoutMs });
        if (driver === "owner") return new Promise(() => undefined); // never resolves
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    const t0 = performance.now();
    const res = await runTakeOver(screenMini(), deps);
    expect(res.ok).toBe(false);
    expect(performance.now() - t0).toBeLessThan(400);
    expect(calls.map((c) => c.driver)).toEqual(["owner", "agent"]);
    expect(calls[0]?.timeoutMs).toBeLessThanOrEqual(80);
  });

  it("waits for drive on the confirmed pane key (not the stale subagent threadId) for box browsers", async () => {
    const waitedKeys: string[] = [];
    const boxTile: ComputerTile = {
      id: "box\nsubagent-9",
      entry: {
        host: "box",
        row: { threadId: "subagent-9", since: 1, lastCallAt: 1, apps: [{ name: "Browser", bundleId: null, window: null }], running: null, tier: null, computer: "browser:root-pane-1" },
        previewable: true,
        previewHost: "box",
        previewKey: "subagent-9",
      },
      title: "Browser",
      doing: null,
      where: "The box",
      driving: false,
      browser: true,
      pane: "root-pane-1",
      shownOn: null,
      computer: "browser:root-pane-1",
      idle: false,
    };
    const deps: TakeOverDeps = {
      retryDelaysMs: [],
      timeoutMs: 2_000,
      async driveRequest() {
        computerSessionsStore.setState({
          byHost: {
            box: [{ threadId: "root-pane-1", since: 1, lastCallAt: 1, apps: [{ name: "Browser", bundleId: null, window: null }], running: null, tier: null, computer: "browser:root-pane-1", driver: "owner" }],
          },
        });
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      async waitForDrive(_h, previewKey) {
        waitedKeys.push(previewKey);
        return { ok: true };
      },
    };
    const res = await runTakeOver(boxTile, deps);
    expect(res).toEqual({ ok: true });
    expect(waitedKeys).toEqual(["root-pane-1"]);
  });

  it("auto-clears failures recorded through setTakeOverFailed after 2 minutes", () => {
    vi.useFakeTimers();
    const key = takeOverKey(vmTile());
    setTakeOverFailed(key, "Not connected");
    expect(takeOverStore.getState().byKey[key]).toMatchObject({ status: "failed", reason: "Not connected" });
    vi.advanceTimersByTime(120_000);
    expect(takeOverStore.getState().byKey[key]).toBeUndefined();
  });

  it("calls prepareDrive before driveRequest so flushed host pushes never race ahead of it", async () => {
    const order: string[] = [];
    const deps: TakeOverDeps = {
      retryDelaysMs: [],
      timeoutMs: 2_000,
      prepareDrive() {
        order.push("prepareDrive");
      },
      async driveRequest() {
        order.push("driveRequest");
        computerSessionsStore.setState({
          byHost: {
            box: [{ threadId: "vm:windows", since: 1, lastCallAt: 1, apps: [{ name: "Windows VM", bundleId: null, window: null }], running: null, tier: null, computer: "vm:windows", driver: "owner" }],
          },
        });
      },
      wakeVm: async () => undefined,
      refreshSessions: async () => undefined,
      waitForDrive: async () => ({ ok: true }),
    };
    await expect(runTakeOver(vmTile(), deps)).resolves.toEqual({ ok: true });
    expect(order).toEqual(["prepareDrive", "driveRequest"]);
  });
});
