import { beforeEach, describe, expect, it, vi } from "vitest";
import { carryFile, carryFolder, TooBig, type CarryDeps } from "./carry";

const files: Record<string, string> = {};
const landed: Record<string, string> = {};
let ended: boolean[] = [];
let kept: string | null = null;
let over = false;

const deps = (): CarryDeps => ({
  part: async (_host, path, offset) => {
    if (path.endsWith(".pem")) throw new Error("forbidden: fs.readPart names a key or sign-in");
    const text = files[path];
    if (text === undefined) throw new Error("ENOENT");
    // Three bytes at a time, as a long file comes in parts.
    return { dataBase64: btoa(text.slice(offset, offset + 3)), size: text.length, mtimeMs: 7, version: `${text.length}:7` };
  },
  tree: async (_host, root) => ({
    files: Object.keys(files).filter((p) => p.startsWith(root)).map((p) => ({ relative: p.slice(root.length + 1), size: files[p]!.length, mtimeMs: 7 })),
    folders: ["empty"], bytes: 12, left: 1, over,
  }),
  disk: {
    kept: async () => kept,
    begin: vi.fn(async () => "c1"),
    folder: vi.fn(async () => undefined),
    part: async (_id, relative, bytes) => void (landed[relative] = (landed[relative] ?? "") + new TextDecoder().decode(bytes)),
    end: async (_id, keep) => (ended.push(keep), keep ? "/Downloads/Docket/it" : null),
  },
});
const from = (path: string, isDir = false) => ({ host: "box", path, name: path.split("/").pop()!, size: 0, isDir });

beforeEach(() => {
  for (const all of [files, landed]) for (const key of Object.keys(all)) delete all[key];
  ended = [];
  kept = null;
  over = false;
});

describe("a file", () => {
  it("comes whole, part by part, and says how far", async () => {
    files["/srv/a.pdf"] = "0123456789";
    const seen: number[] = [];
    expect(await carryFile(deps(), from("/srv/a.pdf"), { onProgress: (done) => seen.push(done) })).toEqual({ path: "/Downloads/Docket/it", left: 0 });
    expect(landed[""]).toBe("0123456789");
    expect(seen).toEqual([3, 6, 9, 10]);
  });
  it("comes when it is empty", async () => {
    files["/srv/empty.pdf"] = "";
    await carryFile(deps(), from("/srv/empty.pdf"));
    expect(landed[""]).toBe("");
  });
  it("is not read again while the copy of its version is here", async () => {
    files["/srv/a.pdf"] = "0123456789";
    kept = "/Downloads/Docket/a.pdf";
    expect(await carryFile(deps(), from("/srv/a.pdf"))).toEqual({ path: kept, left: 0 });
    expect(landed).toEqual({});
  });
  it("takes the unfinished copy away when he stops it", async () => {
    files["/srv/a.pdf"] = "0123456789";
    const stop = new AbortController();
    await expect(carryFile(deps(), from("/srv/a.pdf"), { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toThrow();
    expect(ended).toEqual([false]);
  });
});

describe("a folder", () => {
  it("comes as a tree, and counts what stayed behind", async () => {
    files["/srv/pages/index.html"] = "<p>";
    files["/srv/pages/a/b.txt"] = "bytes";
    files["/srv/pages/server.pem"] = "KEY";
    expect(await carryFolder(deps(), from("/srv/pages", true))).toEqual({ path: "/Downloads/Docket/it", left: 2 });
    expect(landed).toEqual({ "index.html": "<p>", "a/b.txt": "bytes" });
  });
  it("too big is not begun", async () => {
    over = true;
    const d = deps();
    await expect(carryFolder(d, from("/srv/pages", true))).rejects.toBeInstanceOf(TooBig);
    expect(d.disk.begin).not.toHaveBeenCalled();
  });
});
