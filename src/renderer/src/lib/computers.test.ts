import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import { macComputerKey } from "@server/shared/contract-maccomputer";
import { BEING_DRIVEN, WINDOWS_VM, canTakeOver, computerTiles, viewKey, computersMark, driveName, findComputer, handBack, screenRows, takeOver, tileKey, vmWord, type ScreenMachine } from "./computers";
import type { HostState } from "@server/shared/hostState";
import { restingVm, restingVmTiles, type VmState } from "./winvmWake";
import { registry } from "./connection/registry";
import { Transport, type SocketLike } from "./connection/transport";
import { BOX_BROWSER_BUNDLE, computerSessionsStore } from "./computerSessions";
import { resetTakeOver } from "./takeOver";

// These tests use the real takeover sequence. Supply the viewer that confirms
// a live drive feed and publish the host's session update when it grants control.
vi.mock("./video/streams", () => ({
  videoStreams: { prepareDrive: vi.fn(), waitForDrive: async () => ({ ok: true }) },
}));

function confirmDrive(session: ComputerSessionRow) {
  computerSessionsStore.setState({ byHost: { box: [{ ...session, driver: "owner" }] } });
}

afterEach(() => {
  resetTakeOver();
  computerSessionsStore.setState({ byHost: {} });
  vi.restoreAllMocks();
});

const row = (over: Partial<ComputerSessionRow> & { threadId: string }): ComputerSessionRow => ({
  since: 1,
  lastCallAt: 1,
  apps: [{ name: "TextEdit", bundleId: "com.apple.TextEdit", window: "Untitled" }],
  running: null,
  tier: "ax",
  ...over,
});
const chromium = [{ name: "Chromium", bundleId: BOX_BROWSER_BUNDLE, window: "Concur" }];
const titles: Record<string, string> = { "local\nt1": "Fix the invoice", "box\nb1": "File the expense report", "box\nb2": "Book the room" };
const titleOf = (host: string, thread: string): string | null => titles[`${host}\n${thread}`] ?? null;
const nameOf = (host: string): string => (host === "local" ? "this Mac" : "The box");
const mac = { desktop: true, localId: "env_mac" };

describe("every computer being driven now", () => {
  it("is one tile for each live session on every host, the one that acted last first, joined to its thread's title", () => {
    const tiles = computerTiles(
      {
        local: [row({ threadId: "t1", lastCallAt: 5, running: { tool: "computer_click", words: "Clicking Save in TextEdit", startedAt: 5 } })],
        box: [row({ threadId: "b1", lastCallAt: 9, apps: chromium }), row({ threadId: "b2", lastCallAt: 2, apps: chromium })],
      },
      titleOf,
      nameOf,
      mac,
    );
    expect(tiles.map((t) => [t.id, t.title, t.where, t.doing])).toEqual([
      ["box\nb1", "File the expense report", "The box", null],
      ["local\nt1", "Fix the invoice", "this Mac", "Clicking Save in TextEdit"],
      ["box\nb2", "Book the room", "The box", null],
    ]);
    // this Mac draws its own windows and the box's browser
    expect(tiles.every((t) => t.entry.previewable && t.shownOn === null)).toBe(true);
    expect(tiles.map((t) => t.browser)).toEqual([true, false, true]);
    expect(tiles[0].entry).toMatchObject({ previewHost: "box", previewKey: "b1" });
  });

  it("keeps a page he drives as a tile that says so, with nothing running", () => {
    const [tile] = computerTiles({ box: [row({ threadId: "b1", apps: chromium, driver: "owner", running: { tool: "x", words: "stale", startedAt: 1 } })] }, titleOf, nameOf, mac);
    expect(tile).toMatchObject({ driving: true, doing: null, browser: true });
  });

  it("names the machine that alone draws a session this desktop may not", () => {
    // a box thread driving another Mac's window: only that Mac draws it
    const [other] = computerTiles({ box: [row({ threadId: "b1", macPeer: "env_studio", macName: "Studio" })] }, titleOf, nameOf, mac);
    expect(other).toMatchObject({ where: "Studio", shownOn: "Studio", browser: false });
    expect(other.entry.previewable).toBe(false);
    // the browser /ui draws no picture at all
    const web = computerTiles({ box: [row({ threadId: "b1", apps: chromium })] }, titleOf, nameOf, { desktop: false, localId: null });
    expect(web[0].shownOn).toBe("The box");
  });

  it("shows a session a box thread drives on this Mac once, as the box's thread, drawn here", () => {
    const box = `env_${"b".repeat(22)}`;
    const tiles = computerTiles(
      {
        [box]: [row({ threadId: "b1", macPeer: "env_mac", macName: "Landon's MacBook" })],
        // this Mac's own push carries the same session under the bridge's key
        local: [row({ threadId: macComputerKey(box, "b1") })],
      },
      () => "File the expense report",
      nameOf,
      mac,
    );
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ id: `${box}\nb1`, title: "File the expense report", where: "Landon's MacBook", shownOn: null });
    expect(tiles[0].entry).toMatchObject({ previewHost: "local", previewKey: macComputerKey(box, "b1") });
  });

  it("falls back to the window's name for a thread the store does not hold, and is empty when nothing is driven", () => {
    expect(computerTiles({ local: [row({ threadId: "gone" })] }, titleOf, nameOf, mac)[0].title).toBe("Untitled");
    expect(computerTiles({ local: [row({ threadId: "gone", apps: [{ name: "Notes", bundleId: null, window: null }] })] }, titleOf, nameOf, mac)[0].title).toBe("Notes");
    expect(computerTiles({ local: [], box: [] }, titleOf, nameOf, mac)).toEqual([]);
  });

  it("gives each tile the thread whose pane holds its browser, so Take over is asked of the pane", () => {
    const tiles = computerTiles({ box: [row({ threadId: "sub", apps: chromium })] }, titleOf, nameOf, mac, (id) => (id === "sub" ? "root" : id));
    expect(tiles[0].pane).toBe("root");
  });

  it("keeps a pane's one browser page the same tile when its row moves from the thread that drove it to the pane's own", () => {
    const paneOf = (id: string): string => (id === "sub" ? "root" : id);
    const before = computerTiles({ box: [row({ threadId: "sub", apps: chromium })] }, titleOf, nameOf, mac, paneOf);
    const after = computerTiles({ box: [row({ threadId: "root", apps: chromium, driver: "owner" })] }, titleOf, nameOf, mac, paneOf);
    expect(before[0].id).not.toBe(after[0].id);
    expect(tileKey(before[0], before)).toBe(tileKey(after[0], after));
    // two pages of one pane are two tiles, each its thread's; a window that is no browser page is its thread's
    const two = computerTiles({ box: [row({ threadId: "sub", apps: chromium }), row({ threadId: "root", apps: chromium })] }, titleOf, nameOf, mac, paneOf);
    expect(two.map((t) => tileKey(t, two)).sort()).toEqual(two.map((t) => t.id).sort());
    const window = computerTiles({ local: [row({ threadId: "t1" })] }, titleOf, nameOf, mac);
    expect(tileKey(window[0], window)).toBe(window[0].id);
  });

  it("finds the page a full view was opened on after Take over moved its row to the pane's thread", () => {
    const paneOf = (id: string): string => (id === "sub" ? "root" : id);
    const before = computerTiles({ box: [row({ threadId: "sub", apps: chromium })] }, titleOf, nameOf, mac, paneOf);
    const after = computerTiles({ box: [row({ threadId: "root", apps: chromium, driver: "owner" })] }, titleOf, nameOf, mac, paneOf);
    expect(findComputer(before, "box", "sub", "root")).toBe(before[0]);
    expect(findComputer(after, "box", "sub", "root")).toBe(after[0]);
    // another pane's page, another host's, and a window that is no browser page are not it
    expect(findComputer(after, "box", "b2", "b2")).toBeNull();
    expect(findComputer(after, "local", "sub", "root")).toBeNull();
    expect(findComputer(computerTiles({ box: [row({ threadId: "root" })] }, titleOf, nameOf, mac, paneOf), "box", "sub", "root")).toBeNull();
  });

  it("takes over and hands back in one call each, naming the pane's page: the host stops what drove it", async () => {
    const calls: unknown[] = [];
    vi.spyOn(registry, "link").mockImplementation(() => ({
      request: async (method: string, params: { driver: string }) => {
        calls.push([method, params]);
        if (params.driver === "owner") confirmDrive(row({ threadId: "root", apps: chromium }));
      },
    }) as never);
    const paneOf = (id: string): string => (id === "sub" ? "root" : id);
    const tiles = computerTiles({ box: [row({ threadId: "sub", apps: chromium }), row({ threadId: "b2", apps: chromium })] }, titleOf, nameOf, mac, paneOf);
    const tile = tiles.find((t) => t.pane === "root")!;
    expect(driveName(tile)).toBe("browser:root");
    await takeOver(tile);
    await handBack(tile);
    expect(calls).toEqual([
      ["computer.drive", { computer: "browser:root", driver: "owner" }],
      ["computer.drive", { computer: "browser:root", driver: "agent" }],
    ]);
  });

  it("names each tile's computer, and says when nothing drives it", () => {
    const tiles = computerTiles({ box: [row({ threadId: "w1", apps: chromium, computer: "browser:w1", idle: true })], local: [row({ threadId: "t1" })] }, titleOf, nameOf, mac);
    expect(tiles.map((t) => [t.computer, t.idle])).toEqual(
      expect.arrayContaining([
        ["browser:w1", true],
        ["window:t1", false],
      ]),
    );
  });

  it("marks the rail's row: waiting while a card needs him, working while anything is driven, nothing otherwise, and never a count", () => {
    expect(computersMark({})).toBeNull();
    // the box's page after its last act is listed, and is not working
    expect(computersMark({ box: [row({ threadId: "w1", apps: chromium, idle: true })] })).toBeNull();
    expect(computersMark({ local: [], box: [] })).toBeNull();
    expect(computersMark({ local: [row({ threadId: "t1" })] })).toBe("working");
    expect(computersMark({ local: [row({ threadId: "t1" })], box: [row({ threadId: "b1", macPeer: "env_mac", asking: { line: "Allow TextEdit?" } })] })).toBe("waiting");
    // this Mac's own row of a session a box thread drives here is that thread's, counted once and never alone
    expect(computersMark({ local: [row({ threadId: macComputerKey(`env_${"b".repeat(22)}`, "b1") })] })).toBeNull();
  });
});

describe("the Windows VM", () => {
  const vm = (over: Partial<ComputerSessionRow> = {}): ComputerSessionRow => row({ threadId: "vm:windows", apps: [{ name: "Windows VM", bundleId: null, window: null }], tier: null, computer: "vm:windows", idle: true, ...over });

  it("is one tile titled by its own name while no thread holds it, its picture asked for by its name, and not working", () => {
    const [tile] = computerTiles({ box: [vm()] }, titleOf, nameOf, mac);
    expect(tile).toMatchObject({ title: "Windows VM", where: "The box", computer: "vm:windows", browser: false, idle: true });
    expect(tile.entry).toMatchObject({ previewable: true, previewHost: "box", previewKey: "vm:windows" });
    expect(canTakeOver(tile)).toBe(true);
    expect(computersMark({ box: [vm()] })).toBeNull();
  });

  it("is titled by the thread that holds it, and keeps its picture's name", () => {
    const [tile] = computerTiles({ box: [vm({ threadId: "b1", idle: undefined })] }, titleOf, nameOf, mac);
    expect(tile.title).toBe("File the expense report");
    expect(tile.entry.previewKey).toBe("vm:windows");
    expect(computersMark({ box: [vm({ threadId: "b1", idle: undefined })] })).toBe("working");
  });

  it("is one tile and one view through his Take over: the thread its row is listed under changes, its name does not", () => {
    const [byThread] = computerTiles({ box: [vm({ threadId: "b1", idle: undefined })] }, titleOf, nameOf, mac);
    const [his] = computerTiles({ box: [vm({ driver: "owner", idle: undefined })] }, titleOf, nameOf, mac);
    expect(tileKey(byThread, [byThread])).toBe(tileKey(his, [his]));
    expect(viewKey(byThread)).toBe("vm:windows");
    expect(findComputer([his], "box", "vm:windows", "vm:windows")).toBe(his);
    expect(findComputer([his], "local", "vm:windows", "vm:windows")).toBeNull();
    expect(his.driving).toBe(true);
  });

  it("offers no Take over with no window of its own", () => {
    const [tile] = computerTiles({ box: [vm({ pictureOnly: true })] }, titleOf, nameOf, mac);
    expect(tile.pictureOnly).toBe(true);
    expect(canTakeOver(tile)).toBe(false);
  });

  const at = (state: VmState["state"]): VmState => ({ state, cannot: null, error: null });

  it("is a tile in every state: drawn from its state, under the key its live tile has, while it has no row", () => {
    const [asleep] = restingVmTiles({ box: at("asleep") }, [], nameOf);
    const [live] = computerTiles({ box: [vm()] }, titleOf, nameOf, mac);
    expect(asleep).toMatchObject({ title: "Windows VM", where: "The box", computer: "vm:windows", idle: true, doing: null, vm: at("asleep") });
    expect(tileKey(asleep, [asleep])).toBe(tileKey(live, [live]));
    // no stream is asked for it
    expect(asleep.entry.previewable).toBe(false);
    // its row is there: the live tile alone
    expect(restingVmTiles({ box: at("awake") }, [live], nameOf)).toEqual([]);
    // awake before its row came: still a tile, waking
    expect(restingVmTiles({ box: at("awake") }, [], nameOf)[0].vm?.state).toBe("awake");
    expect(restingVm(at("awake"))).toMatchObject({ line: "Waking the Windows VM", busy: true, wakes: false });
  });

  it("says its state in words, and only an asleep or sleeping one is woken by the stage", () => {
    expect(restingVm(at("asleep"))).toEqual({ line: "Asleep", busy: false, wakes: true });
    expect(restingVm(at("going-to-sleep"))).toMatchObject({ busy: true, wakes: true });
    expect(restingVm(at("none"))).toEqual({ line: "Not set up: Settings → Work → Windows VM", busy: false, wakes: false });
    expect(restingVm(at("setting-up"))).toMatchObject({ line: "Setting up the Windows VM", wakes: false });
  });

  it("offers Take over asleep, going to sleep or waking, and none while it is not set up or sets up", () => {
    const offered = (state: VmState["state"]) => canTakeOver(restingVmTiles({ box: at(state) }, [], nameOf)[0]);
    expect(["asleep", "going-to-sleep", "waking", "awake"].map((s) => offered(s as VmState["state"]))).toEqual([true, true, true, true]);
    expect(offered("none")).toBe(false);
    expect(offered("setting-up")).toBe(false);
  });

  it("is woken by Take over before the wheel is asked for, so one press takes over whatever its state", async () => {
    const calls: string[] = [];
    vi.spyOn(registry, "link").mockReturnValue({
      request: async (method: string) => {
        calls.push(method);
        if (method === "computer.drive") confirmDrive(vm());
      },
    } as never);
    await takeOver(restingVmTiles({ box: at("asleep") }, [], nameOf)[0]);
    expect(calls).toEqual(["work.winvm.wake", "computer.drive"]);
    vi.restoreAllMocks();
  });

  describe("over a real link, a wake longer than a read's deadline", () => {
    // the transport's own deadlines over a fake socket: his wake in 1.0.382 took 42 s, and the press failed at 30
    async function linked() {
      const sent: { id: string; method: string }[] = [];
      let socket!: SocketLike & { onmessage: ((e: { data: string }) => void) | null };
      const t = new Transport("ws://box", "box", {
        socket: () => (socket = { readyState: 1, onopen: null, onclose: null, onerror: null, onmessage: null, send: (d: string) => void sent.push(JSON.parse(d)), close: () => {} }),
      });
      const open = t.open();
      socket.onmessage?.({ data: JSON.stringify({ push: "hello", environmentId: "box", contract: 3, caps: [] }) });
      await open;
      vi.spyOn(registry, "link").mockReturnValue({ request: (m: string, p: unknown, options?: { timeoutMs?: number }) => t.request(m, p, options) } as never);
      const answer = (method: string, frame: { ok: true; result: unknown } | { ok: false; error: string }) =>
        socket.onmessage?.({ data: JSON.stringify({ id: sent.find((s) => s.method === method)!.id, ...frame }) });
      return { sent: () => sent.map((s) => s.method), answer };
    }
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("waits out the wake, then takes the wheel: never a bare error at 30 s", async () => {
      const box = await linked();
      let done = false;
      const press = takeOver(restingVmTiles({ box: at("asleep") }, [], nameOf)[0]).then(() => void (done = true));
      await vi.advanceTimersByTimeAsync(41_000);
      expect(box.sent()).toEqual(["work.winvm.wake"]);
      box.answer("work.winvm.wake", { ok: true, result: { state: "awake" } });
      await vi.advanceTimersByTimeAsync(0);
      await vi.dynamicImportSettled();
      expect(box.sent()).toEqual(["work.winvm.wake", "computer.drive"]);
      confirmDrive(vm());
      box.answer("computer.drive", { ok: true, result: { computer: "vm:windows", driver: "owner" } });
      await press;
      expect(done).toBe(true);
    });

    it("fails with the keeper's own cause, and asks for no wheel", async () => {
      const box = await linked();
      const press = takeOver(restingVmTiles({ box: at("asleep") }, [], nameOf)[0]).catch((err: Error) => err.message);
      await vi.advanceTimersByTimeAsync(50_000);
      box.answer("work.winvm.wake", { ok: false, error: "The service in the Windows VM did not answer." });
      expect(await press).toBe("The service in the Windows VM did not answer");
      expect(box.sent()).toEqual(["work.winvm.wake"]);
    });
  });
});


describe("Screens' list", () => {
  const up = (id: string, name: string, link: HostState["link"] = { is: "online" }, at?: boolean): HostState => ({ id, name, own: false, platform: "darwin", link, ...(at ? { at } : {}) });
  const machines: ScreenMachine[] = [
    { id: "env_pro", name: "MacBook Pro 16", screen: true },
    { id: "box", name: "The box", screen: false },
    { id: "env_mini", name: "Mac mini", screen: true },
    { id: "env_pc", name: "Gaming PC", screen: true },
    { id: "env_lent", name: "Lent PC", screen: false },
  ];
  const states: Record<string, HostState> = {
    env_pro: up("env_pro", "MacBook Pro 16"),
    env_mini: up("env_mini", "Mac mini", { is: "online" }, true),
    env_pc: up("env_pc", "Gaming PC", { is: "asleep" }),
  };
  const asleep: VmState = { state: "asleep", cannot: null, error: null };
  const driven = (over: Partial<ComputerSessionRow> & { threadId: string }, host = "box") =>
    computerTiles({ [host]: [row({ apps: chromium, ...over })] }, titleOf, nameOf, mac)[0]!;
  const keys = (groups: ReturnType<typeof screenRows>) => groups.map((g) => [g.label, g.rows.map((r) => [r.key, r.name, r.word])]);

  it("lists the computers in his order, the VM where its host stands, each with one word when it is not simply up", () => {
    expect(keys(screenRows(machines, states, { box: asleep }, []))).toEqual([
      [
        null,
        [
          ["env_pro\nscreen:env_pro", "MacBook Pro 16", null],
          ["box\nvm:windows", WINDOWS_VM, "Asleep"],
          ["env_mini\nscreen:env_mini", "Mac mini", "In use"],
          ["env_pc\nscreen:env_pc", "Gaming PC", "Asleep"],
        ],
      ],
    ]);
  });

  it("says each state's one word, and the VM's own", () => {
    const word = (link: HostState["link"]) => screenRows([machines[0]!], { env_pro: up("env_pro", "MacBook Pro 16", link) }, {}, [])[0]!.rows[0]!.word;
    expect(word({ is: "locked" })).toBe("Locked");
    expect(word({ is: "offline", since: 5 })).toBe("Offline");
    expect(word({ is: "trying", first: false, retryAt: null })).toBe("Reconnecting…");
    expect(word({ is: "refused" })).toBe("Signed out");
    // a state not known yet says nothing
    expect(screenRows([machines[0]!], {}, {}, [])[0]!.rows[0]!.word).toBeNull();
    expect((["asleep", "going-to-sleep", "waking", "setting-up", "none", "awake"] as const).map((state) => vmWord({ state, cannot: null, error: null }))).toEqual([
      "Asleep",
      "Asleep",
      "Waking",
      "Setting up",
      "Not set up",
      null,
    ]);
  });

  it("puts what agents drive under Being driven, the one that acted last first, and folds the VM's session into its row", () => {
    const fix = driven({ threadId: "b1", lastCallAt: 4 });
    const book = driven({ threadId: "b2", lastCallAt: 8, asking: true } as never);
    const vm = driven({ threadId: "w1", lastCallAt: 9, computer: "vm:windows", asking: true } as never);
    const groups = screenRows(machines, states, { box: asleep }, [fix, book, vm]);
    expect(groups.map((g) => g.label)).toEqual([null, BEING_DRIVEN]);
    expect(groups[1]!.rows.map((r) => [r.name, r.asking, r.word, r.lastCallAt, r.tile === book || r.tile === fix])).toEqual([
      ["Book the room", true, null, 8, true],
      ["File the expense report", false, null, 4, true],
    ]);
    // the VM keeps its own name and place; the thread that holds it is the bar's title, and its card marks the row
    expect(groups[0]!.rows[1]).toMatchObject({ key: "box\nvm:windows", kind: "vm", name: WINDOWS_VM, word: null, asking: true, lastCallAt: null, tile: vm });
  });

  it("has a VM whose host is not in his list after the rest, and no group that would be empty", () => {
    expect(keys(screenRows([], {}, { box: asleep }, []))).toEqual([[null, [["box\nvm:windows", WINDOWS_VM, "Asleep"]]]]);
    expect(screenRows([], {}, {}, [])).toEqual([]);
    const only = screenRows([], {}, {}, [driven({ threadId: "b1" })]);
    expect(only.map((g) => g.label)).toEqual([BEING_DRIVEN]);
  });
});
