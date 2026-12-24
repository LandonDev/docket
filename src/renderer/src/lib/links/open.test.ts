// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FsPathInfo } from "@shared/contract-fsgit";

const w = vi.hoisted(() => ({
  holds: {} as Record<string, Record<string, { size?: number; isDir?: boolean; text?: string }>>,
  bridge: {
    open: vi.fn(async () => "opened"), kept: vi.fn(async () => null), begin: vi.fn(async (_of: { name: string }) => "c1"), folder: vi.fn(async () => undefined), part: vi.fn(async () => undefined),
    end: vi.fn(async () => "/Downloads/Docket/copy"),
  },
  reveal: vi.fn(async () => undefined),
  confirm: vi.fn(async () => true),
  error: vi.fn(),
  jobFiles: vi.fn(async () => undefined),
  job: undefined as unknown,
  owners: [] as string[],
  over: false,
}));
const NAMES: Record<string, string> = { local: "MacBook Pro", box: "The box", mini: "Mac mini" };
vi.mock("../connection/registry", () => ({
  registry: {
    primaryEnvironmentId: "local",
    environments: () => Object.entries(NAMES).map(([id, name]) => ({ id, name, platform: id === "box" ? "linux" : "darwin" })),
    environment: (id: string) => (NAMES[id] ? { id, name: NAMES[id], platform: id === "box" ? "linux" : "darwin" } : undefined),
    link: () => ({ connected: true }),
  },
}));
vi.mock("../native", () => ({
  isWebMode: () => false,
  linkedFiles: () => w.bridge,
  invokeOn: async (host: string, command: string, args: { path?: string; paths?: string[]; offset?: number }) => {
    const at = (path: string) => w.holds[host]?.[path];
    if (command === "inspect_paths") return args.paths!.flatMap((path): FsPathInfo[] => (at(path) ? [{ path, name: path.split("/").pop()!, size: at(path)!.size ?? 3, isDir: !!at(path)!.isDir }] : []));
    if (command === "read_tree") return { files: [], folders: [], bytes: 0, left: 0, over: w.over };
    const text = at(args.path!)?.text ?? "abc";
    return { dataBase64: btoa(text.slice(args.offset)), size: text.length, mtimeMs: 1, version: "1" };
  },
}));
vi.mock("../fs", () => ({ digestFiles: async () => [{ sha256: null }], revealPath: w.reveal }));
vi.mock("../farMedia", () => ({ reachedThroughBox: (id: string) => id === "mini" }));
vi.mock("../macBridge", () => ({ macBridgeStore: { getState: () => ({ threads: {}, localId: "env_me" }) }, loadThreadBridge: async () => null }));
vi.mock("../tcserver/projects", () => ({ ownersOfPath: () => w.owners }));
vi.mock("../tcserver/store", () => ({ sessionStore: { metaOf: () => ({}) } }));
vi.mock("../tcserver/workspaces", () => ({ workspaceStore: { getSnapshot: () => ({ projects: [], workspaces: [] }) } }));
vi.mock("../fileIndex", () => ({ resolveOpenablePath: async (_cwd: string, path: string) => (path === "/repo/a.ts" ? "/repo/src/a.ts" : path) }));
vi.mock("../../work/mail/threadJob", () => ({ jobOf: () => w.job }));
vi.mock("../../work/files/openFrom", () => ({ openInFiles: w.jobFiles }));
vi.mock("../../chrome/confirmQueue", () => ({ confirmAction: w.confirm }));
vi.mock("../../components/ui/toaster", () => ({ loadToast: async () => Object.assign(vi.fn(), { error: w.error, loading: vi.fn(), dismiss: vi.fn() }) }));

import { openLinked, revealLinked } from "./open";
import { closeFolderLook, folderLook } from "./folderLook";

const onOpenFile = vi.fn();
const press = (path: string, more: object = {}) => openLinked({ path, threadHost: "box", sessionId: "s", cwd: "/repo", onOpenFile, ...more });

beforeEach(() => {
  vi.clearAllMocks();
  w.bridge.open.mockResolvedValue("opened");
  w.holds = {};
  w.job = undefined;
  w.owners = [];
  w.over = false;
  closeFolderLook();
});

describe("a press on a link", () => {
  it("opens a document and a folder of this computer here, with no copy", async () => {
    w.holds = { local: { "/Users/me/a.pdf": {}, "/Users/me/pages": { isDir: true } } };
    await press("/Users/me/a.pdf");
    await press("/Users/me/pages");
    expect(w.bridge.open.mock.calls).toEqual([["/Users/me/a.pdf"], ["/Users/me/pages"]]);
    expect(w.bridge.begin).not.toHaveBeenCalled();
  });
  it("copies a document and a folder of another computer here, and opens the copy", async () => {
    w.holds = { box: { "/tmp/a.pdf": {}, "/tmp/pages": { isDir: true } } };
    await press("/tmp/a.pdf");
    await press("/tmp/pages");
    expect(w.bridge.begin).toHaveBeenCalledTimes(2);
    expect(w.bridge.open.mock.calls).toEqual([["/Downloads/Docket/copy"], ["/Downloads/Docket/copy"]]);
  });
  it("shows code in Docket from where it lies, at its line", async () => {
    w.holds = { box: { "/repo/src/a.ts": {} } };
    await press("/repo/src/a.ts", { line: 12, column: 3 });
    expect(onOpenFile).toHaveBeenCalledWith("/repo/src/a.ts", { line: 12, column: 3 }, { onHost: "box" });
    expect(w.bridge.begin).not.toHaveBeenCalled();
  });
  it("draws a picture from where it lies, or from a copy where the viewer cannot reach", async () => {
    w.holds = { box: { "/tmp/a.png": {} }, mini: { "/tmp/b.png": {} } };
    await press("/tmp/a.png");
    expect(onOpenFile).toHaveBeenLastCalledWith("/tmp/a.png", undefined, { onHost: "box" });
    await press("/tmp/b.png");
    expect(onOpenFile).toHaveBeenLastCalledWith("/Downloads/Docket/copy", undefined, { onHost: "local" });
  });
  it("finds the one file a shortened name stands for", async () => {
    w.holds = { box: { "/repo/src/a.ts": {} } };
    await press("/repo/a.ts");
    expect(onOpenFile).toHaveBeenCalledWith("/repo/src/a.ts", undefined, { onHost: "box" });
  });
  it("reads a file whose name says nothing: text is shown, bytes go to the main process, which runs none", async () => {
    w.holds = { box: { "/tmp/notes": { text: "words" }, "/tmp/tool": { text: "\u007fELF\0" } } };
    await press("/tmp/notes");
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    await press("/tmp/tool");
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(w.bridge.open).toHaveBeenCalledTimes(1);
  });
  it("opens a job's document in its Files, and here when that place may not hold it", async () => {
    w.job = { id: "ws", environmentId: "box" };
    w.holds = { box: { "/job/Plan.docx": {} } };
    await press("/job/Plan.docx");
    expect(w.jobFiles).toHaveBeenCalledWith(w.job, { ref: { at: "file", host: "box", path: "/job/Plan.docx" }, name: "Plan.docx" });
    expect(w.bridge.open).not.toHaveBeenCalled();
    w.jobFiles.mockRejectedValueOnce(new Error("not there"));
    await press("/job/Plan.docx");
    expect(w.bridge.open).toHaveBeenCalledWith("/Downloads/Docket/copy");
  });
  it("asks once before a very big file, and copies nothing on no", async () => {
    w.holds = { box: { "/tmp/film.mkv.zip": { size: 3 * 1024 ** 3 } } };
    w.confirm.mockResolvedValueOnce(false);
    await press("/tmp/film.mkv.zip");
    expect(w.confirm).toHaveBeenCalledTimes(1);
    expect(w.bridge.begin).not.toHaveBeenCalled();
    expect(w.error).not.toHaveBeenCalled();
  });
  it("looks at a folder too big to copy where it lies", async () => {
    w.over = true;
    w.holds = { box: { "/tmp/runs": { isDir: true } } };
    await press("/tmp/runs");
    expect(folderLook()).toMatchObject({ folder: { host: "box", path: "/tmp/runs" }, tooBig: true });
    expect(w.bridge.open).not.toHaveBeenCalled();
  });
  it("says in one line where a missing file was looked for", async () => {
    await press("/tmp/gone.pdf");
    expect(w.error).toHaveBeenCalledWith("Couldn't find gone.pdf", { description: "It is not on MacBook Pro, the box and Mac mini." });
  });
  it("copies once for two presses", async () => {
    w.holds = { box: { "/tmp/a.pdf": {} } };
    w.bridge.end.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r("/Downloads/Docket/copy"), 30)));
    await Promise.all([press("/tmp/a.pdf", { sessionId: undefined }), press("/tmp/a.pdf", { sessionId: undefined })]);
    expect(w.bridge.begin).toHaveBeenCalledTimes(1);
  });
});

it("Reveal shows the thing itself, or the copy once made", async () => {
  w.holds = { local: { "/Users/me/go.command": {} }, box: { "/tmp/go.sh": {} } };
  const at = { threadHost: "box", onOpenFile };
  await revealLinked({ path: "/Users/me/go.command", ...at });
  await revealLinked({ path: "/tmp/go.sh", ...at });
  expect(w.reveal.mock.calls).toEqual([["/Users/me/go.command"], ["/Downloads/Docket/copy"]]);
  expect(w.bridge.open).not.toHaveBeenCalled();
});
