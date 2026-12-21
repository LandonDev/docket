import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComputerTile } from "./computers";
import { computerSessionsStore } from "./computerSessions";
import { TimeoutError } from "./connection/transport";
import { holdDrive, HAND_BACK_AFTER_MS } from "./driveHold";
import { resetScreens, screenTile, screensStore } from "./screens";
import { isTransientTakeOverError, resetTakeOver, runTakeOver, takeOverFailureLine, takeOverKey, takeOverStore, type TakeOverDeps } from "./takeOver";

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
        if (driver === "owner" && attempts < 3) throw new TimeoutError("no answer in 30 s");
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

  it("classifies transient vs policy errors accurately and always produces a non-empty plain failure line", () => {
    expect(isTransientTakeOverError(new TimeoutError("no answer in 30 s"))).toBe(true);
    expect(isTransientTakeOverError(new Error("unavailable: mac-env did not answer"))).toBe(true);
    expect(isTransientTakeOverError(new Error("forbidden: a managed computer's window does not take over a computer"))).toBe(false);
    expect(isTransientTakeOverError(new Error("Mac mini is locked. Its screen can't be unlocked from the picture."))).toBe(false);
    expect(takeOverFailureLine(new Error("TypeError at /srv/agents/out/main.js:42"), vmTile())).toBe("Couldn't take over. Try again");
  });
});
