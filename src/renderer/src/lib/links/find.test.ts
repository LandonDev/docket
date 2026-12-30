import { describe, expect, it, vi } from "vitest";
import { findLinked, lookedWords, mayHold, namedComputer, type FindDeps, type LinkPlace } from "./find";

const COMPUTERS = [
  { id: "local", name: "MacBook Pro", platform: "darwin" },
  { id: "box", name: "The box", platform: "linux" },
  { id: "mini", name: "Mac mini", platform: "darwin" },
  { id: "pc", name: "GamingPC", platform: "win32" },
];

/** Who holds what: `size` tells two files of one path apart, a string is a refusal, null a computer that is away. */
function world(holds: Record<string, Record<string, number | "dir"> | string | null>, same = false) {
  const inspect = vi.fn(async (id: string, path: string) => {
    const has = holds[id];
    if (typeof has === "string") throw new Error(has);
    const it = has?.[path];
    return it === undefined ? null : { path, name: path.split("/").pop()!, size: it === "dir" ? 0 : it, isDir: it === "dir" };
  });
  const deps: FindDeps = { primary: "local", computers: () => COMPUTERS, connected: (id) => holds[id] !== null, inspect, same: async () => same };
  const find = async (at: LinkPlace) => {
    const { found, asked } = await findLinked(at, deps);
    return { on: found?.host ?? null, asked: asked.map((a) => `${a.host}:${a.is}`), words: lookedWords(asked, (id) => COMPUTERS.find((c) => c.id === id)!.name) };
  };
  return { find, inspect };
}

describe("where a link's file is", () => {
  it("opens what this computer has, without troubling the others", async () => {
    const w = world({ local: { "/Users/me/pages": "dir" }, box: {} });
    expect((await w.find({ path: "/Users/me/pages", threadHost: "box" })).on).toBe("local");
    expect(w.inspect).toHaveBeenCalledTimes(2);
  });
  it("else the thread's computer, else any other of his", async () => {
    expect((await world({ box: { "/tmp/a.pdf": 1 } }).find({ path: "/tmp/a.pdf", threadHost: "box" })).on).toBe("box");
    expect((await world({ mini: { "/Users/me/a.pdf": 1 } }).find({ path: "/Users/me/a.pdf", threadHost: "box" })).on).toBe("mini");
  });
  it("asks the computer the link names first, and looks on when it is not there", async () => {
    const holds = { local: { "/Users/me/a.pdf": 1 }, mini: { "/Users/me/a.pdf": 2 } };
    expect(await world(holds).find({ path: "/Users/me/a.pdf", threadHost: "box", named: "mini" })).toMatchObject({ on: "mini", asked: ["mini:here"] });
    expect((await world({ local: holds.local }).find({ path: "/Users/me/a.pdf", threadHost: "box", named: "mini" })).on).toBe("local");
  });
  it("takes the thread's own where two hold the path, unless this computer's is the very same", async () => {
    const holds = { local: { "/tmp/a.log": 5 }, box: { "/tmp/a.log": 5 } };
    const at = { path: "/tmp/a.log", threadHost: "box" };
    expect((await world(holds, false).find(at)).on).toBe("box");
    expect((await world(holds, true).find(at)).on).toBe("local");
    // A file in the thread's own folder is the one it is working on, however alike the other is.
    expect((await world(holds, true).find({ ...at, threads: true })).on).toBe("box");
  });
  it("says where it looked, and who did not answer", async () => {
    const got = await world({ local: {}, box: {}, mini: null }).find({ path: "/Users/me/gone.pdf", threadHost: "box" });
    expect(got).toMatchObject({ on: null, words: "It is not on MacBook Pro or The box. Mac mini did not answer." });
    // A path no Windows PC can hold is never asked of one.
    expect(got.asked).not.toContain("pc:missing");
  });
  it("keeps a wall's own words", async () => {
    const got = await world({ box: "forbidden: fs.inspectPaths names a key or sign-in" }).find({ path: "~/.ssh/id_rsa", threadHost: "box" });
    expect(got.asked).toContain("box:refused");
  });
  it("names a computer whose Docket cannot be asked yet, and still opens what another has", async () => {
    const mini = "forbidden: fs.inspectPaths does not relay to another host";
    const pc = "forbidden: fs.inspectPaths is not carried by a relayed lane";
    expect((await world({ local: {}, box: {}, mini }).find({ path: "/tmp/quick.png", threadHost: "box" })).words).toBe("It is not on MacBook Pro or The box. Update Docket on Mac mini to look there.");
    expect((await world({ local: {}, box: {}, mini, pc }).find({ path: "~/quick.png", threadHost: "box" })).words).toContain("Update Docket on Mac mini and GamingPC to look there.");
    expect((await world({ local: {}, box: { "/tmp/quick.png": 5 }, mini }).find({ path: "/tmp/quick.png", threadHost: "mini" })).on).toBe("box");
  });
});

it("holds a drive path to a PC and a whole path to the rest", () => {
  expect(mayHold("C:/Users/me/a.txt", "win32")).toBe(true);
  expect(mayHold("C:/Users/me/a.txt", "darwin")).toBe(false);
  expect(mayHold("/Users/me/a.txt", "win32")).toBe(false);
  expect(mayHold("~/a.txt", "win32")).toBe(true);
});

it("knows a computer by its name in an address, or its id", () => {
  expect(namedComputer("macbook-pro", COMPUTERS)).toBe("local");
  expect(namedComputer("Mac mini", COMPUTERS)).toBe("mini");
  expect(namedComputer("box", COMPUTERS)).toBe("box");
  expect(namedComputer("nobody", COMPUTERS)).toBeUndefined();
});
