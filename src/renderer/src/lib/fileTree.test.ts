import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FsEntry } from "./fs";
import {
  forgetDir,
  lastListed,
  listCachedDir,
  notifyDirsChanged,
  peekDir,
  refreshDir,
  subscribeDirsChanged,
} from "./fileTree";

const root = "/tmp/empty-project";

function entry(name: string): FsEntry {
  return {
    name,
    path: `${root}/${name}`,
    isDir: false,
    ignored: false,
  };
}

const listDir = vi.fn<(path: string) => Promise<FsEntry[]>>();

/** The next ask waits: call the result to answer it. */
function held(): (entries: FsEntry[]) => void {
  let answer!: (entries: FsEntry[]) => void;
  listDir.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  return answer;
}

vi.mock("./fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./fs")>();
  return {
    ...actual,
    listDir: (environmentId: string, path: string) => { expect(environmentId).toBe("local"); return listDir(path); },
  };
});

describe("fileTree cache", () => {
  beforeEach(() => {
    forgetDir(root);
    listDir.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the first listing until refreshDir", async () => {
    listDir.mockResolvedValueOnce([]);
    await listCachedDir(root);
    expect(peekDir(root)).toEqual([]);

    listDir.mockResolvedValueOnce([entry("hello.ts")]);
    expect(await listCachedDir(root)).toEqual([]);
    expect(listDir).toHaveBeenCalledTimes(1);

    expect(await refreshDir(root)).toEqual([entry("hello.ts")]);
    expect(peekDir(root)).toEqual([entry("hello.ts")]);
  });

  it("a refresh drops every listing, asks for none itself and tells the trees", async () => {
    vi.useFakeTimers();
    listDir.mockResolvedValueOnce([entry("kept.ts")]);
    await listCachedDir(root);

    const onChange = vi.fn();
    const stop = subscribeDirsChanged(onChange);
    notifyDirsChanged();
    notifyDirsChanged();
    expect(peekDir(root)).toEqual([entry("kept.ts")]);

    await vi.runAllTimersAsync();
    expect(peekDir(root)).toBeNull();
    expect(lastListed(root)).toEqual([entry("kept.ts")]);
    expect(listDir).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
  });

  it("a failed ask keeps the folder's last good rows until it is forgotten", async () => {
    listDir.mockResolvedValueOnce([entry("kept.ts")]);
    await listCachedDir(root);
    listDir.mockRejectedValueOnce(new Error("link down"));
    await expect(refreshDir(root)).rejects.toThrow("link down");
    expect(peekDir(root)).toBeNull();
    expect(lastListed(root)).toEqual([entry("kept.ts")]);
    forgetDir(root);
    expect(lastListed(root)).toBeNull();
  });

  it("sends one ask for a folder two trees want", async () => {
    const answer = held();
    const both = Promise.all([listCachedDir(root), listCachedDir(root)]);
    answer([entry("one.ts")]);
    expect(await both).toEqual([[entry("one.ts")], [entry("one.ts")]]);
    expect(listDir).toHaveBeenCalledTimes(1);
  });

  it("never keeps an older answer that comes after a newer ask", async () => {
    const older = held();
    const first = listCachedDir(root);
    const newer = held();
    const second = refreshDir(root);
    newer([entry("new.ts")]);
    await second;
    older([entry("old.ts")]);
    await first;
    expect(peekDir(root)).toEqual([entry("new.ts")]);
    expect(lastListed(root)).toEqual([entry("new.ts")]);
  });

  it("a refresh waits for the asks still out, and keeps none sent before it", async () => {
    vi.useFakeTimers();
    const slow = held();
    const first = listCachedDir(root);
    const onChange = vi.fn();
    const stop = subscribeDirsChanged(onChange);
    notifyDirsChanged();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChange).not.toHaveBeenCalled();
    // One more ask goes out during the wait: the refresh passes it, so its answer is not kept.
    const late = held();
    const second = listCachedDir(`${root}/late`);
    slow([entry("slow.ts")]);
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(peekDir(root)).toBeNull();
    expect(lastListed(root)).toEqual([entry("slow.ts")]);
    late([entry("late/old.ts")]);
    await second;
    expect(peekDir(`${root}/late`)).toBeNull();
    stop();
  });
});

vi.mock("./tcserver/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tcserver/projects")>()),
  hostOfCwd: () => "local",
}));
