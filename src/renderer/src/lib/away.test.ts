import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwaySnapshot } from "@server/shared/contract-away";
import { awayStateFrom, type AwayState } from "@server/shared/away";
import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { AWAY_NO_WORKSPACE, attachAwayLink, awayOn, awayView, awayParams, awayStore, awayViewOf, onAwayPush, resetAwayForTest, sendAway, setAway, toggleAway, toggleAwayIn } from "./away";
import { showAwayPlaces } from "./awayPlace";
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

/** A state with these workspaces' own switches over the kinds' (off unless named); a workspace's record and a kind that is on are stamped `at`. */
const spaces = (own: Record<string, boolean>, all: { code?: boolean; work?: boolean } = {}, at = 2): AwayState =>
  awayStateFrom({
    all: { code: { on: !!all.code, at: all.code ? at : 1, by: "env_mac" }, work: { on: !!all.work, at: all.work ? at : 1, by: "env_mac" } },
    spaces: Object.fromEntries(Object.entries(own).map(([key, on]) => [key, { on, at, by: "env_mac" }])),
  });

/** The window names the test's workspaces, as a layout would. */
const named = (): void => showAwayPlaces({ front: null, spaces: [{ key: REPO, label: "Atlas" }, { key: OTHER, label: "Notes" }, { key: JOB, label: "Studio" }] });

beforeEach(() => named());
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

  it("draws every workspace at once, the ones away by name, and the workspace in front", () => {
    const SPACES = [{ key: "chats", label: "Chats" }, { key: REPO, label: "Atlas" }, { key: OTHER, label: "Notes" }, { key: JOB, label: "Studio" }, { key: "workChats", label: "Work chats" }];
    const view = (state: AwayState, key: string | null, work = true) => {
      const { here, any, all, away } = awayViewOf(state, { key, label: "Atlas" }, SPACES, work);
      return { here, any, all, away: away.map((space) => space.label) };
    };
    expect(view(spaces({}), REPO)).toEqual({ here: false, any: false, all: false, away: [] });
    expect(view(spaces({ [REPO]: true }), REPO)).toEqual({ here: true, any: true, all: false, away: ["Atlas"] });
    expect(view(spaces({ [REPO]: true, [JOB]: true }), OTHER)).toEqual({ here: false, any: true, all: false, away: ["Atlas", "Studio"] });
    // every workspace: both kinds on, and no workspace's own record off; the list is every workspace, in the window's order
    expect(view(spaces({}, { code: true, work: true }), JOB)).toEqual({ here: true, any: true, all: true, away: ["Chats", "Atlas", "Notes", "Studio", "Work chats"] });
    expect(view(spaces({ [REPO]: false }, { code: true, work: true }, 5), JOB)).toEqual({ here: true, any: true, all: false, away: ["Chats", "Notes", "Studio", "Work chats"] });
    // while no computer has Work, Work's switches count for nothing: Code's alone are "all", "any" and the list
    expect(view(spaces({}, { code: true, work: false }), REPO, false)).toEqual({ here: true, any: true, all: true, away: ["Chats", "Atlas", "Notes"] });
    expect(view(spaces({ [JOB]: true }), REPO, false)).toEqual({ here: false, any: false, all: false, away: [] });
    // no key: never on here
    expect(view(spaces({}, { code: true, work: true }), null).here).toBe(false);
    // a record of a workspace the window lists no more is still shown, so he can turn it off
    expect(view(spaces({ "job:gone": true, "code:env_x:w9": true }), REPO).away).toEqual(["gone", "w9"]);
  });

  it("reads this machine's hold on one-workspace presses from its host's word, at open and from a push", () => {
    expect(awayView().held).toBe(false);
    const local = fakeLink(registry.primaryEnvironmentId, { state: spaces({}), decided: { since: 0, threads: [] } });
    attachAwayLink(local.link);
    local.push({ state: spaces({ [REPO]: true }), decided: { since: 0, threads: [] }, spacesHeld: true });
    expect(awayView().held).toBe(true);
    // another computer's hold is its own
    const box = fakeLink("env_box", { state: spaces({}), decided: { since: 0, threads: [] } });
    attachAwayLink(box.link);
    local.push({ state: spaces({ [REPO]: true }), decided: { since: 0, threads: [] } });
    box.push({ state: spaces({}), decided: { since: 0, threads: [] }, spacesHeld: true });
    expect(awayView().held).toBe(false);
  });

  it("says since when all went on, and nothing while only some are", () => {
    const at = (state: AwayState, work = true) => awayViewOf(state, { key: null, label: "" }, [], work).at;
    expect(at(spaces({}, { code: true, work: true }, 7))).toBe(7);
    expect(at(spaces({ [REPO]: true }, {}, 9))).toBe(0);
    expect(at(spaces({}))).toBe(0);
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

  it("the foot's press is all workspaces: on from none or some, off once every one is", async () => {
    let state = spaces({ [JOB]: true });
    const request = vi.fn(async (_m: string, p: { enabled?: boolean; code?: boolean }) => {
      const on = !!(p.enabled ?? p.code);
      state = spaces({}, { code: on, work: on }, Date.now() + 5);
      return { state };
    });
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    awayStore.setState({ hosts: { [registry.primaryEnvironmentId]: { state, decided: { since: 1, threads: [] } } } });
    toggleAway();
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("away.set", { code: true }));
    await vi.waitFor(() => expect(awayOn(REPO)).toBe(true));
    toggleAway();
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("away.set", { code: false }));
    vi.restoreAllMocks();
  });

  it("flips one workspace by its key; turns on only a workspace the window can name; nothing for no key", async () => {
    const request = vi.fn(async () => ({ state: spaces({ [JOB]: true }, {}, 9) }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request } as never);
    toggleAwayIn(null);
    toggleAwayIn(undefined);
    expect(request).not.toHaveBeenCalled();
    // a key no layout and no computer named: refused here, before anything is sent
    await expect(sendAway({ space: { key: "job:unnamed", on: true } })).rejects.toThrow(AWAY_NO_WORKSPACE);
    showAwayPlaces({ front: null, spaces: [{ key: "code:local:w1", label: "Atlas" }] });
    await expect(sendAway({ space: { key: "code:local:w1", on: true } })).rejects.toThrow(AWAY_NO_WORKSPACE);
    expect(request).not.toHaveBeenCalled();
    showAwayPlaces({ front: null, spaces: [{ key: JOB, label: "Studio" }] });
    toggleAwayIn(JOB);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("away.set", { space: { key: JOB, on: true } }));
    // turning OFF needs no name: a record of a workspace since removed can still be cleared
    await sendAway({ space: { key: "job:gone", on: false } });
    expect(request).toHaveBeenLastCalledWith("away.set", { space: { key: "job:gone", on: false } });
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
    // one workspace alone behind an older computer: the host's reason is one he can act on, so it is said whole
    request.mockRejectedValue(new Error(`away.set: ${AWAY_SPACE_HELD}`));
    expect(await setAway({ space: { key: REPO, on: false } })).toBe(false);
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith(AWAY_SPACE_HELD));
    request.mockRejectedValue(new Error("refused"));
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

