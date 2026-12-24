import { loadToast } from "../../components/ui/toaster";
import { confirmAction } from "../../chrome/confirmQueue";
import type { FsPart, FsPathInfo, FsTree } from "@shared/contract-fsgit";
import { ASK_PAST_BYTES, FOLDER_MOST, isMedia, nameOf, readsAsText, wayOf } from "@shared/linkOpens";
import { sizeWords, threadCanvasOf } from "@shared/work/files";
import { registry } from "../connection/registry";
import { reachedThroughBox } from "../farMedia";
import { digestFiles, revealPath } from "../fs";
import { nameInLine } from "../hostWords";
import { loadThreadBridge, macBridgeStore } from "../macBridge";
import { invokeOn, isWebMode, linkedFiles } from "../native";
import { fenceWords } from "../openFailure";
import { isEqualOrInside } from "../paths";
import { underMacHome } from "../pathHost";
import type { OpenFileFn } from "../search";
import { ownersOfPath } from "../tcserver/projects";
import { sessionStore } from "../tcserver/store";
import { workspaceStore } from "../tcserver/workspaces";
import { workErrorWords } from "../workErrorWords";
import { bridgeMacOf } from "../threadFile";
import { bytesOf, carryFile, carryFolder, TooBig, type Carried, type CarryDeps } from "./carry";
import { findLinked, lookedWords, namedComputer, type FindDeps, type Found, type LinkAnswer } from "./find";
import { lookAtFolder } from "./folderLook";

/**
 * A press on a file link of a thread (docs/agents/several-computers.md "A link in a thread opens where he sits"): the
 * thing is found among his computers, then opened on the one he is at. What Docket draws opens in Docket from where it
 * lies; any other document opens in this computer's own app, copied here first when it lies elsewhere; a folder is
 * shown in the file manager. Nothing is ever run (src/shared/linkOpens.ts).
 */
export type LinkAsk = {
  path: string;
  line?: number;
  column?: number;
  /** The computer the link's address names (`file://<computer>/…`). */
  computer?: string;
  /** The thread's folder. */
  cwd?: string;
  sessionId?: string;
  threadHost?: string;
  /** A row of the thread's own tools: the path is on its computer. */
  row?: boolean;
  onOpenFile: OpenFileFn;
};

/** How long a look may take before it says it is looking. */
const QUIET_MS = 400;
/** Past this two files of one path and size are not hashed to learn whether they are one. */
const COMPARE_MOST = 64 * 1024 * 1024;

const computerName = (host: string): string => nameInLine(registry.environment(host)?.name ?? "another computer");

const findDeps = (): FindDeps => ({
  primary: registry.primaryEnvironmentId,
  computers: () => registry.environments(),
  connected: (id) => !!registry.link(id)?.connected,
  inspect: async (id, path) => (await invokeOn<FsPathInfo[]>(id, "inspect_paths", { paths: [path] }))[0] ?? null,
  same: async (a, b) => {
    if (a.size > COMPARE_MOST) return false;
    const [mine, theirs] = await Promise.all([a, b].map((f) => digestFiles(f.host, [f.path])));
    return !!mine?.[0]?.sha256 && mine[0].sha256 === theirs?.[0]?.sha256;
  },
});

const carryDeps = (): CarryDeps => ({
  part: (host, path, offset, length, version) => invokeOn<FsPart>(host, "read_file_part", { path, offset, length, ...(version ? { version } : {}) }),
  tree: (host, path) => invokeOn<FsTree>(host, "read_tree", { path, ...FOLDER_MOST }),
  disk: linkedFiles(),
});

/** The Mac this thread's bridge reaches, for a path a Mac's home holds. */
async function bridgeOf(ask: LinkAsk): Promise<string | undefined> {
  const { threadHost, sessionId, path } = ask;
  if (!threadHost || !sessionId || !underMacHome(path) || registry.environment(threadHost)?.platform === "darwin") return undefined;
  const known = macBridgeStore.getState().threads[sessionId] ?? (await loadThreadBridge(threadHost, sessionId));
  return bridgeMacOf(known, macBridgeStore.getState().localId);
}

/** The path is in the thread's own folder, or in a project its computer holds. */
const threadsOwn = (ask: LinkAsk): boolean => !!ask.row || (!!ask.cwd && isEqualOrInside(ask.path, ask.cwd)) || (!!ask.threadHost && ownersOfPath(ask.path).includes(ask.threadHost));

async function find(ask: LinkAsk): Promise<{ found: Found | null; asked: LinkAnswer[] }> {
  const deps = findDeps();
  const at = { named: namedComputer(ask.computer, deps.computers()), threadHost: ask.threadHost, bridgeMac: await bridgeOf(ask), threads: threadsOwn(ask) };
  const first = await findLinked({ ...at, path: ask.path }, deps);
  if (first.found || !ask.cwd || !isEqualOrInside(ask.path, ask.cwd)) return first;
  // A name a thread shortened ("lib/a.ts" for src/lib/a.ts): the one file of its project that ends so.
  const { resolveOpenablePath } = await import("../fileIndex");
  const near = await resolveOpenablePath(ask.cwd, ask.path).catch(() => undefined);
  if (!near || near === ask.path) return first;
  const again = await findLinked({ ...at, path: near }, deps);
  return again.found ? again : first;
}

/** One line over the thread while a press is under way, once it takes a moment: finding, then copying, with Cancel. */
function progress(name: string) {
  const id = `link:${name}`;
  const stop = new AbortController();
  let line: { title: string; description?: string; cancel?: true } | null = { title: `Finding ${name}` };
  let slow = false;
  const draw = (): void =>
    void loadToast().then((toast) => {
      if (line && slow) toast.loading(line.title, { id, description: line.description, duration: Infinity, ...(line.cancel ? { cancel: { label: "Cancel", onClick: () => stop.abort() } } : {}) });
    });
  const timer = window.setTimeout(() => {
    slow = true;
    draw();
  }, QUIET_MS);
  const end = (): void => {
    line = null;
    window.clearTimeout(timer);
    if (slow) void loadToast().then((toast) => toast.dismiss(id));
  };
  return {
    signal: stop.signal,
    copying: (host: string, done: number, total: number) => {
      if (!line) return;
      line = { title: `Copying ${name}`, description: `${sizeWords(done)} of ${sizeWords(total)} from ${computerName(host)}`, cancel: true };
      draw();
    },
    /** Out of the way of a question of its own. */
    pause: () => void (line = null, slow && void loadToast().then((toast) => toast.dismiss(id))),
    resume: () => void ((line = { title: `Copying ${name}`, cancel: true }), draw()),
    end,
  };
}
type Progress = ReturnType<typeof progress>;

const failed = (title: string, description?: string): void => void loadToast().then((toast) => toast.error(title, { description }));

/** The error as he reads it: a wall's own words, a computer one release behind, else its first line. */
function whyNot(err: unknown, host: string): string {
  const words = (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
  const name = registry.environment(host)?.name ?? null;
  if (/^bad request/i.test(words)) return `Update Docket on ${computerName(host)} first.`;
  return fenceWords(words, name) ?? workErrorWords(err) ?? words;
}

/** Copies on their way here, by what they are of: a second press waits on the first. */
const going = new Map<string, Promise<Carried | null>>();

/** The thing on this computer, copied if it lies on another; null when he said no or stopped it. */
function here(found: Found, told: Progress): Promise<Carried | null> {
  if (found.host === registry.primaryEnvironmentId && !isWebMode()) return Promise.resolve({ path: found.path, left: 0 });
  const key = `${found.host}\n${found.path}`;
  const under = going.get(key);
  if (under) return under;
  const bring = async (): Promise<Carried | null> => {
    if (!found.isDir && found.size > ASK_PAST_BYTES) {
      told.pause();
      if (!(await confirmAction({ title: `Copy ${found.name} here?`, body: `It is ${sizeWords(found.size)}, on ${computerName(found.host)}.`, action: "Copy" }))) return null;
      told.resume();
    }
    // Shown at whole steps, so a fast lane does not redraw the line for each part.
    let step = -1;
    const onProgress = (done: number, total: number): void => {
      const now = total ? Math.floor((done / total) * 50) : 50;
      if (now === step) return;
      step = now;
      told.copying(found.host, done, total);
    };
    try {
      return await (found.isDir ? carryFolder : carryFile)(carryDeps(), found, { onProgress, signal: told.signal });
    } catch (err) {
      if (told.signal.aborted) return null;
      throw err;
    }
  };
  const run = bring().finally(() => going.delete(key));
  going.set(key, run);
  return run;
}

/** Finds the thing, then acts on it; says in one line what stood in the way. */
async function withFound(ask: LinkAsk, verb: string, act: (found: Found, told: Progress) => Promise<void>): Promise<void> {
  const name = nameOf(ask.path);
  const told = progress(name);
  let at: Found | null = null;
  try {
    const { found, asked } = await find(ask);
    if (!found) {
      const refused = asked.find((a) => a.is === "refused");
      failed(`Couldn't find ${name}`, refused?.is === "refused" ? whyNot(new Error(refused.words), refused.host) : lookedWords(asked, computerName));
      return;
    }
    at = found;
    await act(found, told);
  } catch (err) {
    failed(`Couldn't ${verb} ${name}`, whyNot(err, at?.host ?? registry.primaryEnvironmentId));
  } finally {
    told.end();
  }
}

/** Said once a folder came without all it holds. */
const partly = (found: Found, left: number): void => {
  if (left) void loadToast().then((toast) => toast(`Copied ${found.name}`, { description: `${left} ${left === 1 ? "item" : "items"} stayed on ${computerName(found.host)}: keys, links or files it could not read.` }));
};

/** The thread's job opens it in Files, where the job's documents are edited; false when that place may not hold it. */
async function inJobFiles(ask: LinkAsk, found: Found): Promise<boolean> {
  const kind = threadCanvasOf(found.name);
  if (!ask.sessionId || !kind || !["document", "sheet", "slides", "pdf"].includes(kind)) return false;
  const [{ jobOf }, { openInFiles }] = await Promise.all([import("../../work/mail/threadJob"), import("../../work/files/openFrom")]);
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const job = jobOf(sessionStore.metaOf(ask.sessionId), projects, workspaces);
  if (!job) return false;
  const host = found.host === registry.primaryEnvironmentId ? (macBridgeStore.getState().localId ?? found.host) : found.host;
  return openInFiles(job, { ref: { at: "file", host, path: found.path }, name: found.name }).then(
    () => true,
    () => false,
  );
}

/** Whether a file whose name says nothing reads as text. */
async function isText(found: Found): Promise<boolean> {
  const head = await invokeOn<FsPart>(found.host, "read_file_part", { path: found.path, offset: 0, length: 8192 }).catch(() => null);
  return head === null || readsAsText(bytesOf(head.dataBase64));
}

/** One press on a link. */
export function openLinked(ask: LinkAsk): Promise<void> {
  return withFound(ask, "open", async (found, told) => {
    if (found.isDir) {
      if (isWebMode()) return lookAtFolder(found, ask.onOpenFile, false);
      try {
        const came = await here(found, told);
        if (!came) return;
        await linkedFiles().open(came.path);
        partly(found, came.left);
      } catch (err) {
        if (!(err instanceof TooBig)) throw err;
        lookAtFolder(found, ask.onOpenFile, true);
      }
      return;
    }
    const inProject = ownersOfPath(found.path).includes(found.host) || (!!ask.cwd && isEqualOrInside(found.path, ask.cwd));
    const way = wayOf(found.path, { line: ask.line, inProject });
    if (way === "view" || (way === "ask" && (await isText(found)))) {
      // The viewer streams media over the main process's own links, which reach no computer behind the box: it is copied.
      if (isMedia(found.path) && reachedThroughBox(found.host)) {
        const came = await here(found, told);
        if (came) ask.onOpenFile(came.path, undefined, { onHost: registry.primaryEnvironmentId });
        return;
      }
      ask.onOpenFile(found.path, ask.line ? { line: ask.line, column: ask.column } : undefined, { onHost: found.host });
      return;
    }
    if (await inJobFiles(ask, found)) return;
    const came = await here(found, told);
    if (came) await linkedFiles().open(came.path);
  });
}

/** Reveal in Finder: the thing itself, or the copy of it once made. */
export function revealLinked(ask: LinkAsk): Promise<void> {
  return withFound(ask, "show", async (found, told) => {
    try {
      const came = await here(found, told);
      if (!came) return;
      await revealPath(came.path);
      partly(found, came.left);
    } catch (err) {
      if (!(err instanceof TooBig)) throw err;
      lookAtFolder(found, ask.onOpenFile, true);
    }
  });
}
