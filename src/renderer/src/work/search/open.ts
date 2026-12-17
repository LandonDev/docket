import { DESK } from "./desktops";
import { searchFrame } from "../../oneDocket/features/search/bridge";
import { currentCopy } from "../../oneDocket/switch/paneOwnership";
import { permitted } from "../../oneDocket/features/search/scope";
import { registry } from "../../lib/connection";
import { workSwitch } from "../../lib/workSwitch";
import type { CanvasSource, ContextChip } from "@shared/work";
import type { SearchHit } from "@shared/work/search";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { requestTranscriptJump } from "../../lib/transcriptJump";
import { choose, openWorkView, stillChosen, workOpenPort, type OpenWorkView } from "../../lib/workSwitch";
import { linkedWorkspaceIds } from "../../lib/linkedRail";
import { project, projectStore } from "../../stores/project";
import { shell } from "../../stores/shell";
import { workspaceByPath } from "../../lib/tcserver/workspaces";
import { openHeld } from "../canvas/held";
import { openInFiles } from "../files/openFrom";
import { startThreadAbout } from "../shell/WorkColumn";
import { tellOpened } from "./hosts";
import { setSessionArchived } from "../../lib/sessionStore";
import { sessionStore } from "../../lib/tcserver/store";

/**
 * Return on a hit (docs/agents/work-search.md "Opening in place"): the
 * window enters the hit's job when it is in another, the thing opens in its
 * own view, its thread or a Files tab, and the hit's host is told, for
 * Recent. Other screens reach this through a hit, never by import.
 */

export interface OpenDeps {
  workspace(id: string): WorkspaceMeta | undefined;
  /** the workspaces the window is in: the one selected and its copies on other hosts */
  selected(): string[];
  /** move the window to a workspace's folder */
  enter(workspace: WorkspaceMeta): void;
  view(next: OpenWorkView): void;
  thread(sessionId: string, seq?: number): void;
  /** an archived thread back among the live ones, on the host that found it, before it opens; a refusal is thrown */
  restore(sessionId: string, hostId: string): Promise<void>;
  /** Files' own door (work/files/openFrom.ts): the file in a tab of the job, and the Files place shown unless he went elsewhere meanwhile; a refusal is thrown */
  file(workspace: WorkspaceMeta, file: { ref: CanvasSource; name: string }): Promise<void>;
  held(id: string, hostId: string): void;
  startThread(chip: ContextChip, workspace: WorkspaceMeta): void;
  opened(hostId: string, hit: SearchHit): void;
  /** whatever lies over the board (a full-page view, Settings) leaves, so what opens is seen */
  clear(): void;
  /** this open is his latest choice of where to go */
  /** his choice's number (lib/workSwitch.ts `choose`) */
  chose(): number;
  /** nothing was chosen since `mine` */
  stillLatest(mine: number): boolean;
}

/**
 * Restore on the hit's own host. The window may not hold that host's archived
 * list yet (a job he has not opened in this window): the restore rides the
 * thread's link, so its meta is asked of that host first (`ensureMeta`).
 */
export async function restoreOnHost(sessionId: string, hostId: string): Promise<void> {
  if (!sessionStore.metaOf(sessionId)) await sessionStore.ensureMeta(sessionId, hostId);
  await setSessionArchived(sessionId, false);
}

const live: OpenDeps = {
  workspace: (id) => workspaceStore.getSnapshot().workspaces.find((w) => w.id === id),
  selected() {
    const { workspaces } = workspaceStore.getSnapshot();
    const id = workspaceByPath(workspaces, projectStore.getState().projectCwd)?.id ?? null;
    return linkedWorkspaceIds(workspaces, id) ?? [];
  },
  enter: (workspace) => project.enterWorkspace(workspace.path),
  view: (next) => openWorkView(next),
  thread(sessionId, seq) {
    if (seq !== undefined) requestTranscriptJump(sessionId, seq);
    workOpenPort.get()?.(sessionId);
  },
  restore: restoreOnHost,
  file: (workspace, file) => openInFiles(workspace, file),
  held: (id, hostId) => openHeld({ at: "host", id }, hostId),
  startThread: (chip, workspace) => startThreadAbout(chip, null, workspace.path),
  opened: tellOpened,
  clear: () => shell.closeOverlays(),
  chose: () => choose(),
  stillLatest: (mine) => stillChosen(mine, null, ""),
};

export type Opened = "opened" | "gone" | "failed" | "nothing" | "kept";

/** The view a chip's thing opens in, as a sent chip's does (work/canvas/SentChips.tsx), on the thing itself. */
function viewOfChip(chip: ContextChip, workspaceId: string): OpenWorkView | null {
  const ref = chip.ref;
  if (ref.at === "work") return ref.pillar === "routines" ? { workspaceId, view: "routines" } : ref.pillar === "meet" ? { workspaceId, view: "scheduling", at: ref.id } : null;
  if (ref.at !== "lifeos") return null;
  if (ref.table === "tasks") return chip.kind === "card" ? { workspaceId, view: "projects", task: ref.id } : { workspaceId, view: "tasks", task: ref.id };
  if (ref.table === "mailThreads") return { workspaceId, view: "mail", mail: ref.id };
  if (ref.table === "events") return { workspaceId, view: "agenda", event: ref.id };
  if (ref.table === "projects") return { workspaceId, view: "projects", project: ref.id };
  if (ref.table === "people") return { workspaceId, view: "people", person: ref.id };
  return null;
}

/** A LifeOS document a hit names, by its chip or by a way into the Docs view: what Files opens it as. */
function docOf(open: SearchHit["open"]): { ref: unknown; name: string } | null {
  if (open.to === "chip" && open.chip.ref.at === "lifeos" && open.chip.ref.table === "docs") return { ref: { at: "lifeos", table: "docs", id: open.chip.ref.id }, name: open.chip.label };
  if (open.to === "view" && open.view === "docs") {
    const doc = (open.with as { doc?: { id: string; title?: string } } | undefined)?.doc;
    if (doc) return { ref: { at: "lifeos", table: "docs", id: doc.id }, name: doc.title || "Untitled" };
  }
  return null;
}

/** Opens a hit in place. `hostId` is the host that found it. */
export async function openHit(hit: SearchHit, hostId: string, over: Partial<OpenDeps> = {}): Promise<Opened> {
  const d = { ...live, ...over };
  const workspace = hit.workspaceId ? d.workspace(hit.workspaceId) : undefined;
  // The job was removed while the list stood: nothing opens, and nothing is kept for Recent.
  if (hit.workspaceId && !workspace) return "gone";
  const open = hit.open;
  const frame = hostId.startsWith(DESK) ? null : searchFrame();
  if (frame) {
    if (!workSwitch.hosts().has(hostId) || !permitted(registry.statusOf(hostId), true)) return "gone";
    if (workspace && (workspace.environmentId !== hostId || !currentCopy(workspace, workspaceStore.getSnapshot()))) return "gone";
    if (open.to === "thread") {
      const known = sessionStore.metaOf(open.sessionId) ?? sessionStore.get(open.sessionId);
      if (known && known.environmentId !== hostId) return "gone";
    }
  }
  // His latest choice: a file still on its way from a slow host no longer takes the window (lib/workSwitch.ts `choose`).
  const mine = d.chose();

  if (open.to === "thread") {
    // An archived thread is put back first, as the archived list's Restore does; if the host refuses, nothing opens.
    // A restore that waits on its host takes the window only if nothing was chosen since: the thread stays restored,
    // and what he chose meanwhile keeps the window.
    if (open.archived) {
      try {
        await d.restore(open.sessionId, hostId);
      } catch {
        return "failed";
      }
      if (!d.stillLatest(mine)) return "kept";
    }
    // A thread carries its own place: the window follows it there. Whatever lies over the threads (Today, Review,
    // the Inbox, Settings) leaves when the thread takes the pane (App's history opener), not now, so the thread under
    // them is never uncovered while this one loads.
    if (frame) frame.openThread({ host: sessionStore.hostIdOf(hostId), sessionId: open.sessionId }, open.seq);
    else d.thread(open.sessionId, open.seq);
    d.opened(hostId, hit);
    return "opened";
  }
  if (open.to === "chip" && open.chip.ref.at === "work" && open.chip.ref.pillar === "outbox") {
    d.clear();
    d.held(open.chip.ref.id, hostId);
    d.opened(hostId, hit);
    return "opened";
  }
  if (!workspace) return "nothing";

  // A file, a LifeOS document among them (the Docs view folded into Files), and a hit a host a release behind
  // still sends to Docs: Files' own door.
  const file = open.to === "file" ? { ref: open.ref, name: open.name } : docOf(open);
  if (file) {
    // The window moves at once, as for any view, so Return is answered before the job's host has made the tab
    // (a trip over the network for a job on another computer); the file then opens as a Files tab there. Files'
    // door shows the Files place itself, and only if he has not gone elsewhere while the host was slow: this
    // opener shows nothing after the wait.
    d.clear();
    if (!d.selected().includes(workspace.id)) d.enter(workspace);
    try {
      await d.file(workspace, { ref: file.ref as CanvasSource, name: file.name });
    } catch {
      return "failed";
    }
    d.opened(hostId, hit);
    return "opened";
  }
  const view = open.to === "view" ? ({ workspaceId: workspace.id, view: open.view, ...(open.with ?? {}) } as OpenWorkView) : open.to === "chip" ? viewOfChip(open.chip, workspace.id) : null;
  if (!view) return "nothing";
  if (frame && (view.view === "tasks" || view.view === "mail" || view.view === "projects")) {
    const { workspaceId, ...page } = view;
    frame.navigate({ version: 1, kind: "page", target: { host: sessionStore.hostIdOf(hostId), workspaceId }, page });
    d.opened(hostId, hit);
    return "opened";
  }
  d.clear();
  // A view shows only while its workspace is the window's (WorkViewSurface): the window moves first.
  if (!d.selected().includes(workspace.id)) d.enter(workspace);
  d.view(view);
  d.opened(hostId, hit);
  return "opened";
}

/** ⌘↩: a new thread in the hit's job with the thing as its chip. False when the kind is no chip, or the hit is in no job. */
export function startAbout(hit: SearchHit, over: Partial<OpenDeps> = {}): boolean {
  const d = { ...live, ...over };
  const workspace = hit.workspaceId ? d.workspace(hit.workspaceId) : undefined;
  if (!hit.chip || !workspace) return false;
  // His latest choice too: a file still on its way from a slow host must not come up over the draft.
  d.chose();
  d.clear();
  d.startThread(hit.chip, workspace);
  return true;
}

/** Whether ⌘↩ has something to do for a hit. */
export const canStartAbout = (hit: SearchHit): boolean => !!hit.chip && hit.workspaceId !== null;
