import { beforeEach, describe, expect, it, vi } from "vitest";
import { clips, Desk } from "./desk";
import { serverFiles, type End } from "./ends";
import { answerConfirm, fakeComputer, fakeServers } from "./files.testkit";
import { LogTail } from "./log";
import type { Pane } from "./pane";
import { resetWatch } from "./watch";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
const notice = vi.hoisted(() => ({ show: vi.fn(async () => undefined) }));
vi.mock("../../../lib/native", () => ({ systemNotice: notice }));

const A: End = { at: "server", serverId: "server_a" };
const C: End = { at: "server", serverId: "server_c" };
const MAC: End = { at: "computer", link: "local" };
let set: ReturnType<typeof fakeServers>;
let mac: ReturnType<typeof fakeComputer>;
let desk: Desk;

const names = (pane: Pane): string[] => pane.now.rows.map((r) => r.name);
const row = (pane: Pane, name: string) => pane.now.rows.find((r) => r.name === name)!;
const settled = async (): Promise<void> => {
  await vi.waitFor(() => expect(desk.panes.every((p) => !p.now.waiting && !p.now.filling)).toBe(true));
  await new Promise((r) => setTimeout(r, 5));
};
async function start(left: End = A, right: End = C, folders = ["/srv", "/srv"]): Promise<void> {
  desk = new Desk("tab", { two: true, left: { end: left, folder: folders[0]! }, right: { end: right, folder: folders[1]! } });
  desk.use(set.call, set.fake.state(), [mac.computer]);
  set.fake.onPush(() => desk.use(set.call, set.fake.state(), [mac.computer]));
  desk.start();
  await settled();
}

beforeEach(() => {
  resetWatch();
  clips.set({ held: null });
  vi.clearAllMocks();
  set = fakeServers();
  mac = fakeComputer({ "/Users/fake/site": null, "/Users/fake/site/index.html": "<p>", "/Users/fake/notes.txt": "mine" });
  for (const [name, text] of [["app/run.sh", "go"], ["app/lib/a.js", "a"], ["nginx.conf", "server {}\n"], [".env", "KEY=1"], ["access.log", "one\ntwo\n"]] as const) set.fake.file("server_a", `/srv/${name}`, text);
  set.fake.file("server_c", "/srv/keep.txt", "kept");
});

describe("a pane", () => {
  it("calls a folder empty while a copy's part is all it holds, and not one with a hidden file of his", async () => {
    set.fake.file("server_a", "/new/.x1.docket-part", "half");
    set.fake.file("server_c", "/new/.env", "KEY=1");
    await start(A, C, ["/new", "/new"]);
    expect([desk.left.now.rows.length, desk.left.empty, desk.right.now.rows.length, desk.right.empty]).toEqual([0, true, 0, false]);
  });
  it("lists a folder with the hidden ones left out, and goes in, up, back and forward", async () => {
    await start();
    const { left } = desk;
    expect(names(left)).toEqual(["app", "access.log", "nginx.conf"]);
    left.showHidden(true);
    expect(names(left)).toContain(".env");
    await desk.open(left, row(left, "app"));
    expect(left.now.folder).toBe("/srv/app");
    left.up();
    await settled();
    // the folder he came out of is the one picked
    expect([left.now.folder, [...left.now.picked.keys]]).toEqual(["/srv", ["app"]]);
    left.step("back");
    await settled();
    expect(left.now.folder).toBe("/srv/app");
    left.step("back");
    await settled();
    left.step("forward");
    await settled();
    expect([left.now.folder, left.now.back.length, left.now.forward.length]).toEqual(["/srv/app", 1, 1]);
  });
  it("shows rows as they come, and drops the pages of a folder he left", async () => {
    await start();
    let next: (v: unknown) => void = () => undefined;
    const page = (n: number, more: boolean) => ({ folder: "/big", files: Array.from({ length: 500 }, (_, i) => ({ name: `f${n}-${i}`, kind: "file", leadsTo: null, target: null, size: 1, modifiedAt: 1, mode: 0o644, owner: null, group: null })), more: false, next: more ? "n" : null });
    const call = vi.fn().mockResolvedValueOnce(page(1, true)).mockImplementationOnce(() => new Promise((r) => (next = r)));
    desk.use(call as never, set.fake.state(), [mac.computer]);
    void desk.left.go("/big");
    await vi.waitFor(() => expect(desk.left.now.rows).toHaveLength(500));
    expect(desk.left.now.filling).toBe(true);
    desk.use(set.call, set.fake.state(), [mac.computer]);
    await desk.left.go("/srv");
    next(page(2, true));
    await settled();
    expect(names(desk.left)).toEqual(["app", "access.log", "nginx.conf"]);
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("opens the folder of a file whose path he typed, with the file picked, and says what is not there", async () => {
    await start();
    await desk.right.to(A, "/");
    await desk.right.type("/srv/nginx.conf");
    expect([desk.right.now.folder, [...desk.right.now.picked.keys]]).toEqual(["/srv", ["nginx.conf"]]);
    await desk.right.type("nowhere");
    expect(desk.right.now.fault).toMatchObject({ code: "no-file" });
    // a folder that did not open is no step on the way back
    await desk.right.go("/etc");
    desk.right.step("back");
    await settled();
    expect(desk.right.now.folder).toBe("/srv");
  });
  it("finds a name by its first letters and sorts by a column, the largest first", async () => {
    await start();
    desk.left.find("ng");
    expect([...desk.left.now.picked.keys]).toEqual(["nginx.conf"]);
    desk.left.sortBy("size");
    expect(names(desk.left)).toEqual(["app", "nginx.conf", "access.log"]);
  });
});

describe("what he does", () => {
  it("renames, and puts it back", async () => {
    await start();
    await desk.rename(desk.left, row(desk.left, "nginx.conf"), "site.conf");
    await settled();
    expect(names(desk.left)).toContain("site.conf");
    expect(desk.now.undo).toBe("Undo rename");
    await desk.undo();
    await settled();
    expect(names(desk.left)).toContain("nginx.conf");
    expect(desk.now.undo).toBeNull();
    await desk.rename(desk.left, row(desk.left, "nginx.conf"), "a/b");
    expect(toast.error).toHaveBeenLastCalledWith("A name cannot hold /");
  });
  it("leaves alone what he picks while a folder is read again", async () => {
    await start();
    set.fake.hold();
    const read = desk.left.refresh("nginx.conf");
    desk.left.pick("app");
    set.fake.release();
    await read;
    expect([...desk.left.now.picked.keys]).toEqual(["app"]);
  });
  it("makes a folder with its name open, and takes back only an empty one", async () => {
    await start();
    await desk.make(desk.left, "folder");
    const made = desk.left.now.naming!;
    expect(names(desk.left)).toContain(made);
    set.fake.file("server_a", `/srv/${made}/in`, "x");
    await desk.undo();
    expect(toast.error).toHaveBeenCalled();
    expect(set.fake.readFile("server_a", `/srv/${made}/in`)).toBe("x");
  });
  it("moves within a server and puts it back; into itself never", async () => {
    await start(A, A, ["/srv", "/srv/app"]);
    desk.left.pick("nginx.conf");
    desk.copy(desk.left, true, () => undefined);
    expect(desk.paste(desk.right, null)).toBe(true);
    await vi.waitFor(() => expect(names(desk.right)).toContain("nginx.conf"));
    expect(names(desk.left)).not.toContain("nginx.conf");
    await desk.undo();
    await settled();
    expect(names(desk.left)).toContain("nginx.conf");
    const files = desk.left.files!;
    await desk.carry(files, ["/srv/app"], files, "/srv/app/lib", "move");
    expect(toast.error).toHaveBeenLastCalledWith("“app” cannot go into itself.");
  });
  it("copies between two servers through the service, and the folder it lands in is read again", async () => {
    await start();
    desk.left.pick("app");
    const { left, right } = desk;
    await desk.carry(left.files!, ["/srv/app"], right.files!, "/srv", "copy");
    await vi.waitFor(() => expect(names(right)).toEqual(["app", "keep.txt"]));
    expect(set.asked.find((a) => a.method === "servers.transfers.start")?.params).toEqual({ from: [{ at: "server", serverId: "server_a", file: "/srv/app" }], to: { at: "server", serverId: "server_c", file: "/srv" } });
    expect(set.fake.readFile("server_c", "/srv/app/lib/a.js")).toBe("a");
  });
  it("copies from this computer to a server, and a copy beside itself keeps both", async () => {
    await start(MAC, A, ["/Users/fake", "/srv"]);
    desk.bring(["/Users/fake/notes.txt"], desk.right.files!, "/srv");
    await vi.waitFor(() => expect(names(desk.right)).toContain("notes.txt"));
    expect(set.fake.state().transfers[0]!.from).toEqual([{ at: "computer", env: "env_mac", file: "/Users/fake/notes.txt" }]);
    await desk.carry(desk.right.files!, ["/srv/nginx.conf"], desk.right.files!, "/srv", "copy");
    expect(set.fake.state().transfers.at(-1)!.clash).toBe("both");
    // within one computer its own host copies, and no transfer is made
    await desk.carry(desk.left.files!, ["/Users/fake/notes.txt"], desk.left.files!, "/Users/fake/site", "copy");
    expect(mac.asked.some((a) => a.command === "copy_path")).toBe(true);
    expect(set.fake.state().transfers).toHaveLength(2);
  });
  it("pastes what he copied last, wherever that was", async () => {
    await start();
    desk.left.pick("nginx.conf");
    let text = "";
    desk.copy(desk.left, false, (t) => (text = t));
    expect(text).toBe("/srv/nginx.conf");
    // he copied words somewhere else since
    expect(desk.paste(desk.right, "hello")).toBe(false);
    expect(desk.paste(desk.right, text)).toBe(true);
    await vi.waitFor(() => expect(names(desk.right)).toContain("nginx.conf"));
  });
  it("deletes only on his word, which says a folder goes whole", async () => {
    await start();
    desk.left.pick("app");
    const gone = desk.remove(desk.left);
    expect(answerConfirm("cancel")).toMatchObject({ title: "Delete “app” from web-1?", body: "The folder and everything in it are deleted for good.", danger: true });
    await gone;
    expect(set.fake.readFile("server_a", "/srv/app/run.sh")).toBe("go");
    const now = desk.remove(desk.left);
    await answerConfirm("action").run?.();
    await now;
    await settled();
    expect(names(desk.left)).toEqual(["access.log", "nginx.conf"]);
    expect(desk.now.undo).toBeNull();
  });
  it("sets rights and puts them back", async () => {
    await start();
    const { left } = desk;
    await desk.setRights(left, [row(left, "nginx.conf")], { mode: 0o600, owner: "", group: "", all: false });
    await settled();
    expect(row(left, "nginx.conf").file.mode).toBe(0o600);
    await desk.undo();
    await settled();
    expect(row(left, "nginx.conf").file.mode).toBe(0o644);
  });
});

describe("an open file", () => {
  const text = () => desk.left.now.open!.now.face;
  const type = (words: string) => desk.left.now.open!.typedNow({ length: words.length, read: () => words });
  const open = async (name: string): Promise<void> => {
    await desk.open(desk.left, row(desk.left, name));
    await vi.waitFor(() => expect(text().is).not.toBe("waiting"));
  };
  it("saves back where it lies, with the line ends it had", async () => {
    set.fake.file("server_a", "/srv/win.conf", "a\r\nb\r\n");
    await start();
    await open("win.conf");
    type("a\nc\n");
    expect(desk.unsaved).toEqual(["win.conf"]);
    expect(await desk.left.now.open!.save()).toBe(true);
    expect(set.fake.readFile("server_a", "/srv/win.conf")).toBe("a\r\nc\r\n");
    expect(desk.unsaved).toEqual([]);
  });
  it("asks before it goes over what somebody else saved", async () => {
    await start();
    await open("nginx.conf");
    type("mine");
    set.fake.file("server_a", "/srv/nginx.conf", "theirs by now");
    const kept = desk.left.now.open!.save();
    await vi.waitFor(() => expect(answerConfirm("cancel")).toMatchObject({ title: "“nginx.conf” changed on web-1", other: "Open theirs" }));
    expect(await kept).toBe(false);
    expect([set.fake.readFile("server_a", "/srv/nginx.conf"), desk.unsaved]).toEqual(["theirs by now", ["nginx.conf"]]);
    const over = desk.left.now.open!.save();
    await vi.waitFor(() => answerConfirm("action"));
    expect(await over).toBe(true);
    expect(set.fake.readFile("server_a", "/srv/nginx.conf")).toBe("mine");
    type("mine again");
    set.fake.file("server_a", "/srv/nginx.conf", "theirs, once more");
    const theirs = desk.left.now.open!.save();
    await vi.waitFor(() => answerConfirm("other"));
    expect(await theirs).toBe(false);
    expect(text()).toMatchObject({ is: "text", text: { text: "theirs, once more" } });
  });
  it("does not close over unsaved words without asking", async () => {
    await start();
    await open("nginx.conf");
    type("new");
    const stays = desk.close(desk.left);
    await vi.waitFor(() => answerConfirm("cancel"));
    expect([await stays, desk.left.now.open === null]).toEqual([false, false]);
    const goes = desk.close(desk.left);
    await vi.waitFor(() => answerConfirm("other"));
    expect([await goes, desk.left.now.open]).toEqual([true, null]);
    expect(set.fake.readFile("server_a", "/srv/nginx.conf")).toBe("server {}\n");
  });
  it("shows the end of a log, and says so of what is no text", async () => {
    set.fake.file("server_a", "/srv/tool", new Uint8Array([0, 1, 2, 255]));
    await start();
    await open("access.log");
    expect(text()).toMatchObject({ is: "log", editable: true });
    await desk.close(desk.left);
    await open("tool");
    expect(text()).toEqual({ is: "none", why: "It is not text." });
  });
});

describe("a log he follows", () => {
  const shown = (log: LogTail): string => log.now.parts.map((p) => p.text).join("");
  it("starts at a line near its end, takes what is added, and begins again when it is cut", async () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `line ${i} of the log\n`).join("");
    set.fake.file("server_a", "/srv/big.log", lines);
    const log = new LogTail(serverFiles(set.call, { id: "server_a", name: "web-1" }), "/srv/big.log");
    await log.more();
    expect(shown(log)).toMatch(/^line \d+ of the log\n/);
    expect(lines.endsWith(shown(log))).toBe(true);
    expect(log.now.before).toBe(lines.length - shown(log).length);
    set.fake.file("server_a", "/srv/big.log", `${lines}\u001b[31mred\u001b[0m é\n`);
    await log.more();
    expect(shown(log).endsWith("of the log\nred é\n")).toBe(true);
    await log.earlier();
    await log.earlier();
    expect(shown(log)).toBe(`${lines}red é\n`);
    set.fake.file("server_a", "/srv/big.log", "anew\n");
    await log.more();
    expect([shown(log), log.now.anew, log.now.before]).toEqual(["anew\n", true, 0]);
  });
  it("says what went wrong and goes on once it is over", async () => {
    const log = new LogTail(serverFiles(set.call, { id: "server_a", name: "web-1" }), "/srv/access.log");
    set.fake.fail("server_a", "dropped");
    await log.more();
    expect(log.now.fault).toBeTruthy();
    set.fake.fail("server_a", null);
    await log.more();
    expect([log.now.fault, shown(log)]).toEqual([null, "one\ntwo\n"]);
  });
});
