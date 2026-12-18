import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwaySnapshot } from "@server/shared/contract-away";
import { awayStateFrom, type AwayState } from "@server/shared/away";
import { attachAwayLink, awayOn, awayParams, awayStore, awayViewOf, onAwayPush, resetAwayForTest, sendAway, setAway, toggleAway } from "./away";
import { showAwayPlace } from "./awayPlace";
import { registry } from "./connection/registry";
import * as toaster from "../components/ui/toaster";
import type { ServerPush } from "./tcserver/types";
import { markUsable, resetOpenPhase } from "./tcserver/openPhase";

// the window is usable: a host's open runs its second phase, where Away's read is (tcserver/openPhase.ts)
markUsable();

/** A link that answers `away.get` with `snapshot` and lets the test push. */
function fakeLink(environmentId: string, snapshot: AwaySnapshot) {
  let push: (p: ServerPush) => void = () => {};
  let open: () => void = () => {};
  const link = {
    environmentId,
    connected: false,
    request: vi.fn(async () => snapshot),
    onPush: (l: (p: ServerPush) => void) => ((push = l), () => {}),
    onOpen: (l: () => void) => ((open = l), () => {}),
  };
  // a socket that opened is connected, as an EnvLink's is
  return { link: link as never, push: (p: AwaySnapshot) => push({ push: "away", ...p } as ServerPush), open: () => ((link.connected = true), open()) };
}

const snap = (enabled: boolean, at: number, threads: { sessionId: string; count: number }[] = []): AwaySnapshot => ({
  state: { enabled, at, by: "env_mac" },
  decided: { since: at, threads },
});

const REPO = "code:link-a";
const OTHER = "code:env_mac:w2";
const JOB = "job:studio";

/** A state with these workspaces' own switches over the kinds' (off unless named), every record stamped `at`. */
const spaces = (own: Record<string, boolean>, all: { code?: boolean; work?: boolean } = {}, at = 2): AwayState =>
  awayStateFrom({
    all: { code: { on: !!all.code, at: 1, by: "env_mac" }, work: { on: !!all.work, at: 1, by: "env_mac" } },
    spaces: Object.fromEntries(Object.entries(own).map(([key, on]) => [key, { on, at, by: "env_mac" }])),
  });

afterEach(() => resetAwayForTest());

describe("the away store", () => {
  it("reads a host's state at open, and hears only its live pushes as pushes", async () => {
    const heard = vi.fn();
    onAwayPush(heard);
    const box = fakeLink("env_box", snap(true, 10));
    attachAwayLink(box.link);
    box.open();
    await vi.waitFor(() => expect(awayStore.getState().hosts.env_box?.state.enabled).toBe(true));
    expect(heard).not.toHaveBeenCalled();
    box.push(snap(false, 20, [{ sessionId: "a", count: 2 }]));
    expect(heard).toHaveBeenCalledWith("env_box", snap(true, 10), snap(false, 20, [{ sessionId: "a", count: 2 }]));
    expect(awayStore.getState().hosts.env_box?.decided.threads).toEqual([{ sessionId: "a", count: 2 }]);
  });

  it("reads another host's state apart from this machine's", () => {
    const box = fakeLink("env_box", snap(false, 0));
    attachAwayLink(box.link);
    box.push(snap(true, 5));
    expect(awayOn(REPO)).toBe(false);
  });

  it("reads an older host's `enabled` alone as every workspace", () => {
    const local = fakeLink(registry.primaryEnvironmentId, snap(false, 0));
    attachAwayLink(local.link);
    local.push(snap(true, 5));
    expect([awayOn(REPO), awayOn(JOB), awayOn("chats"), awayOn("workChats")]).toEqual([true, true, true, true]);
  });

  it("reads one workspace's switch by its key, and no key or an unknown one as off", () => {
    awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state: spaces({ [REPO]: true }), decided: { since: 1, threads: [] } } } });
    expect(awayOn(REPO)).toBe(true);
    expect([awayOn(OTHER), awayOn(JOB), awayOn("chats")]).toEqual([false, false, false]);
    expect([awayOn(null), awayOn(undefined), awayOn(""), awayOn("repo"), awayOn("code:")]).toEqual([false, false, false, false, false]);
  });

  it("draws the workspace in front: its own switch, and whether Away is on anywhere or everywhere", () => {
    const view = (state: AwayState, key: string | null, work = true) => {
      const { here, any, all } = awayViewOf(state, { key, label: "Atlas" }, work);
      return { here, any, all };
    };
    expect(view(spaces({}), REPO)).toEqual({ here: false, any: false, all: false });
    expect(view(spaces({ [REPO]: true }), REPO)).toEqual({ here: true, any: true, all: false });
    expect(view(spaces({ [REPO]: true }), OTHER)).toEqual({ here: false, any: true, all: false });
    // every workspace: both kinds on, and no workspace's own record off
    expect(view(spaces({}, { code: true, work: true }), JOB)).toEqual({ here: true, any: true, all: true });
    expect(view(spaces({ [REPO]: false }, { code: true, work: true }, 5), JOB)).toEqual({ here: true, any: true, all: false });
    // while no computer has Work, Work's switches count for nothing: Code's alone are "all" and "any"
    expect(view(spaces({}, { code: true, work: false }), REPO, false)).toEqual({ here: true, any: true, all: true });
    expect(view(spaces({ [JOB]: true }), REPO, false)).toEqual({ here: false, any: false, all: false });
    // no key: never on here
    expect(view(spaces({}, { code: true, work: true }), null)).toEqual({ here: false, any: true, all: true });
  });

  it("sets one workspace by its key and nothing else, shown at once", async () => {
    let held = spaces({});
    const request = vi.fn(async (_m: string, p: { space?: { key: string; on: boolean } }) => {
      held = spaces({ ...Object.fromEntries(Object.entries(held.spaces ?? {}).map(([key, mark]) => [key, mark.on])), [p.space!.key]: p.space!.on }, {}, 9);
      return { state: held };
    });
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state: held, decided: { since: 1, threads: [] } } } });
    const flip = setAway({ space: { key: REPO, on: true } });
    expect([awayOn(REPO), awayOn(OTHER), awayOn(JOB)]).toEqual([true, false, false]);
    expect(awayStore.getState().pending).not.toBeNull();
    expect(await flip).toBe(true);
    expect(request).toHaveBeenCalledWith("away.set", { space: { key: REPO, on: true } });
    expect(awayStore.getState().pending).toBeNull();
    expect([awayOn(REPO), awayOn(OTHER), awayOn(JOB)]).toEqual([true, false, false]);
    vi.restoreAllMocks();
  });

  it("keeps a flip shown through an older push until the host answers it, then joins the answer with what was pushed", async () => {
    const local = fakeLink(registry.primaryEnvironmentId, { state: spaces({}), decided: { since: 0, threads: [] } });
    attachAwayLink(local.link);
    let answer: (v: unknown) => void = () => {};
    const request = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    const flip = setAway({ space: { key: REPO, on: true } });
    // the host's word from before the flip arrives late: the row stays on
    local.push({ state: spaces({ [OTHER]: true }, {}, 3), decided: { since: 3, threads: [] } });
    expect(awayOn(REPO)).toBe(true);
    answer({ state: spaces({ [REPO]: true }, {}, Date.now() + 5) });
    await flip;
    // both stand: the answer's record and the pushed one
    expect([awayOn(REPO), awayOn(OTHER)]).toEqual([true, true]);
    vi.restoreAllMocks();
  });

  it("sets all workspaces with `enabled`, and with `code` alone while no computer has Work", async () => {
    const request = vi.fn(async () => ({ state: spaces({}, { code: true, work: true }, 9) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    expect(awayParams({ all: true }, true)).toEqual({ enabled: true });
    expect(awayParams({ all: false }, true)).toEqual({ enabled: false });
    expect(awayParams({ all: true }, false)).toEqual({ code: true });
    expect(awayParams({ space: { key: JOB, on: false } }, false)).toEqual({ space: { key: JOB, on: false } });
    await setAway({ all: true });
    expect(request).toHaveBeenCalledWith("away.set", { code: true });
    vi.restoreAllMocks();
  });

  it("flips the workspace in front, and nothing while it has no key", async () => {
    const request = vi.fn(async () => ({ state: spaces({ [JOB]: true }, {}, 9) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    toggleAway();
    expect(request).not.toHaveBeenCalled();
    showAwayPlace({ key: "code:local:w1", label: "Atlas" });
    toggleAway();
    expect(request).not.toHaveBeenCalled();
    showAwayPlace({ key: JOB, label: "Studio" });
    toggleAway();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("away.set", { space: { key: JOB, on: true } }));
    vi.restoreAllMocks();
  });

  it("answers whether the host saved the flip, puts the row back on a refusal and says so", async () => {
    const error = vi.fn();
    vi.spyOn(toaster, "loadToast").mockResolvedValue({ error } as never);
    const request = vi.fn(async () => ({ state: spaces({ [REPO]: true }, {}, 9) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    expect(await setAway({ space: { key: REPO, on: true } })).toBe(true);
    request.mockRejectedValue(new Error("refused"));
    expect(await setAway({ space: { key: REPO, on: false } })).toBe(false);
    expect(awayStore.getState().pending).toBeNull();
    expect(awayOn(REPO)).toBe(true);
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't change Away"));
    // the page's send rejects with the host's refusal and leaves no toast
    error.mockClear();
    await expect(sendAway({ all: false })).rejects.toThrow("refused");
    expect(error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("Away's read at open, by phase", () => {
  afterEach(() => markUsable());

  it("reads the primary host's state at once, before the second phase; another host's waits for it", async () => {
    resetOpenPhase();
    const local = fakeLink(registry.primaryEnvironmentId, snap(true, 10));
    const box = fakeLink("env_box", snap(true, 10));
    attachAwayLink(local.link);
    attachAwayLink(box.link);
    local.open();
    box.open();
    await new Promise((r) => setTimeout(r, 0));
    const asked = (f: ReturnType<typeof fakeLink>) => (f.link as unknown as { request: { mock: { calls: unknown[] } } }).request.mock.calls.length;
    expect(asked(local)).toBe(1);
    expect(asked(box)).toBe(0);
    markUsable();
    await vi.waitFor(() => expect(asked(box)).toBe(1));
    expect(asked(local)).toBe(1);
  });
});

