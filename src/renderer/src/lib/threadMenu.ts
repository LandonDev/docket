import { tidy, type MenuRow } from "../chrome/menuRows";
import {
  Archive,
  ArrowTurnForward,
  Blocks,
  FoldVertical,
  GalleryHorizontal,
  Globe,
  Laptop,
  Layers,
  ListChecks,
  ListPlus,
  Lock,
  Maximize2,
  MessageSquarePlus,
  PanelRight,
  Pause,
  Pencil,
  Play,
  SlidersHorizontal,
  Square,
  Star,
  StopCircle,
  Target,
  Trash2,
  X,
} from "../chrome/icons";
import { THREAD_LABELS, THREAD_MENU_ICONS, threadTypesFor } from "../surfaces/threads/threadTypes";
import { masterMenuLabel } from "./masterThread";
import type { SessionStatus, ThreadType } from "./tcserver/types";
import type { CoreMethod } from "./linkMayCore";

/**
 * A thread's menu, one list for every surface (the tab chip's right-click,
 * the ⋯ thread menu, the title-bar tab, the rail's rows, the board's rows
 * and the subagent lines under them), so the rows never drift. A surface
 * adds only what it alone can do (`extra`): Open where the thread is not on
 * screen, New pass… on the board, and Start now for a queued board row.
 * chrome/useThreadMenu.tsx answers every pick and mounts the dialogs.
 */

export type ThreadMenuFacts = {
  status: SessionStatus;
  /** A job's thread started it before the job came with it: its successor starts from the job (masterSuccessor.ts successorRefusal). */
  jobStarted?: boolean;
  /** Rename opens RenameThreadDialog (no inline edit where the menu opened), so it ends in "…". */
  renameDialog?: boolean;
  treeHasLiveWork?: boolean;
  treeHasPaused?: boolean;
  threadType: ThreadType | null;
  projectId: string | null;
  parentId: string | null;
  master: boolean;
  /** Live resources on the ledger (worktrees, simulators, dev instances,
   *  dev servers). */
  resources: number;
  /** The rows Resources… can remove: the ledger less its dev servers, which
   *  live in Activity and the dev servers pane. 0 disables the row. */
  removable: number;
  /** null: no Goal… row (the harness keeps no goal, or no composer is on
   *  screen to answer); else checked while a goal runs. */
  goal: boolean | null;
  /** The Mac bridge's switch, for a thread on another host than the Mac. */
  bridge?: { on: boolean; online: boolean; inherited: boolean; known: boolean };
  /** "Move to <host>…" rows (useThreadHost). */
  moves: readonly MenuRow[];
  /** Open to the side: a pane is focused on screen and it is not this thread's. */
  side?: boolean;
  /** The thread has an open tab: Close tab (Close pane in a split); `shortcut` is ⌘W's caps when it is the focused pane. */
  close?: { split: boolean; shortcut?: string };
  /** The Dev server row, checked while the Dev servers pane is open; null (or absent)
   *  when no host can serve the thread's project and none of its servers runs. */
  dev?: { open: boolean } | null;
  /** Minted here and never sent: the host does not know it yet. */
  draft?: boolean;
  /** A Work thread of a workspace, with Work on: Save as a play… (docs/agents/work-plays.md). */
  play?: boolean;
  /** It works in a repo it opened (lib/openedRepos.ts): Dev server serves that repo, a Work thread's too. */
  repo?: boolean;
  /** A Work thread or draft (lib/workRow.ts): Work's two types, no Dev server, Resources… only when it has some. */
  work?: boolean;
  /** A job's own thread where it takes every type (lib/workspacePolicy.ts): the Type submenu lists them all. */
  everyType?: boolean;
  /** What this window's key may ask the thread's host (`linkMay`, D5): a row it may not use is not drawn. Absent: all. */
  may?: (method: CoreMethod) => boolean;
};

/** The host method each of the menu's verbs sends (shared/capabilities.ts judges it); rows absent here are this window's own. */
export const THREAD_MENU_METHODS: Readonly<Record<string, CoreMethod>> = {
  "new-pass": "session.create",
  "start-now": "session.start",
  rename: "session.rename",
  type: "session.retype",
  tune: "session.tune",
  goal: "session.setGoal",
  resume: "session.resume",
  pause: "session.pause",
  compact: "session.compact",
  killBackground: "session.killBackground",
  stop: "session.interrupt",
  "mac-bridge": "macBridge.thread.set",
  "mac-bridge-rules": "macBridge.thread.set",
  "save-play": "session.create",
  resources: "resources.remove",
  master: "session.setMaster",
  "batch-new": "session.create",
  "batch-adopt": "batch.adopt",
  "batch-rules": "session.setThreadRules",
  "master-next": "session.create",
  "remove-queue": "session.archive",
  archive: "session.archive",
  delete: "session.delete",
};

/** The clean-up row's word and its form's title: "Resources" in Classic. One Docket names it "Clean up" at load
 *  (oneDocket/root/OneApp.tsx), so its Resources tab, what threads made for him, keeps his word. */
let cleanUpWord = "Resources";
export const cleanUpTitle = (): string => cleanUpWord;
export function nameCleanUp(word: string): () => void {
  const was = cleanUpWord;
  cleanUpWord = word;
  return () => void (cleanUpWord = was);
}

export type ThreadMenuExtra = { open?: boolean; newPass?: boolean };

/** Compact runs as a turn, so only a thread with no turn in flight offers it:
 *  the thread menu's row and the context meter's button share this rule. */
export function canCompact(
  facts: Pick<ThreadMenuFacts, "status" | "treeHasLiveWork" | "treeHasPaused">,
): boolean {
  const { status } = facts;
  const working = !!facts.treeHasLiveWork || status === "running" || status === "starting";
  const paused = status === "paused" || !!facts.treeHasPaused;
  return !working && !paused && status !== "stopped" && status !== "queued" && status !== "waiting";
}

/** The thread types with an options dialog (chrome/ThreadTune.tsx). */
const TUNABLE: ReadonlySet<ThreadType> = new Set(["orchestration", "research"]);

/** The types the Type submenu lists: the startable ones, and a retired type's own row ticked on its old threads. */
const withOwn = (types: readonly ThreadType[], own: ThreadType): readonly ThreadType[] => (types.includes(own) ? types : [...types, own]);

type TreeFacts = { parentId?: string | null; treeHasLiveWork?: boolean; treeHasPaused?: boolean };

/** The tree facts a thread's menu reads: its root's, as the host last published them. A subagent's own copy is the
 *  same root's facts and can be a push behind (the host pushes the root as a resume takes and lets go of the tree). */
export function treeFactsOf(id: string, get: (id: string) => TreeFacts | null | undefined): Pick<TreeFacts, 'treeHasLiveWork' | 'treeHasPaused'> {
  const own = get(id)
  let root = own
  for (let n = 0; root?.parentId && n < 64; n++) {
    const up = get(root.parentId)
    if (!up) break
    root = up
  }
  return { treeHasLiveWork: root?.treeHasLiveWork ?? own?.treeHasLiveWork, treeHasPaused: root?.treeHasPaused ?? own?.treeHasPaused }
}

/** What the menu's Continue resumes: the tree, through its root's own Resume, when the root says the tree is paused (a
 *  stopped child's own resume is refused there); else the thread itself. */
export function continueTargetOf(id: string, get: (id: string) => TreeFacts | null | undefined): string {
  let rootId = id;
  for (let n = 0; n < 64; n++) {
    const parent = get(rootId)?.parentId;
    if (!parent || !get(parent)) break;
    rootId = parent;
  }
  return rootId !== id && get(rootId)?.treeHasPaused ? rootId : id;
}

export function threadMenuRows(facts: ThreadMenuFacts, extra: ThreadMenuExtra = {}): MenuRow[] {
  const { status } = facts;
  const queued = status === "queued";
  const paused = status === "paused" || !!facts.treeHasPaused;
  const stopped = status === "stopped";
  const working = !!facts.treeHasLiveWork || status === "running" || status === "starting";
  const live = working || paused || status === "waiting" || status === "watching";
  const type = facts.threadType ?? "chat";
  const rows: MenuRow[] = [];

  if (extra.open) rows.push({ kind: "item", id: "open", label: "Open", icon: Maximize2 });
  if (extra.newPass) rows.push({ kind: "item", id: "new-pass", label: "New pass…", icon: MessageSquarePlus });
  if (queued && (extra.open || extra.newPass)) rows.push({ kind: "item", id: "start-now", label: "Start now", icon: Play });
  // The keyboard's way to the chip drag: split the focused pane and open the thread beside it.
  if (facts.side) rows.push({ kind: "item", id: "side", label: "Open to the side", icon: PanelRight });
  if (facts.close)
    rows.push({
      kind: "item",
      id: "close-tab",
      label: facts.close.split ? "Close pane" : "Close tab",
      icon: X,
      ...(facts.close.shortcut ? { shortcut: facts.close.shortcut } : {}),
    });
  rows.push({ kind: "sep" });

  rows.push({ kind: "item", id: "rename", label: facts.renameDialog ? "Rename…" : "Rename", icon: Pencil });
  // A retype drops the harness, so a live thread waits until it settles.
  rows.push({
    kind: "sub",
    id: "type",
    label: "Type",
    icon: Layers,
    disabled: live,
    ...(live ? { reason: "Stop or wait for the turn to end" } : {}),
    // An old row of a retired type (orchestration) still sees its own type ticked.
    items: withOwn(threadTypesFor(!!facts.work && !facts.everyType), type).map((each) => ({
      kind: "item",
      id: `type:${each}`,
      label: THREAD_LABELS[each],
      icon: THREAD_MENU_ICONS[each],
      checked: each === type,
    })),
  });
  if (TUNABLE.has(type)) rows.push({ kind: "item", id: "tune", label: `${THREAD_LABELS[type]} options…`, icon: SlidersHorizontal });
  if (facts.goal !== null) rows.push({ kind: "item", id: "goal", label: "Goal…", icon: Target, checked: facts.goal });
  rows.push({ kind: "sep" });

  if (paused) rows.push({ kind: "item", id: "resume", label: "Continue", icon: Play });
  // The harness is gone: the same resume boots a fresh one on the transcript.
  else if (stopped) rows.push({ kind: "item", id: "resume", label: "Resume", icon: Play });
  else if (working) rows.push({ kind: "item", id: "pause", label: "Pause", icon: Pause });
  if (canCompact(facts)) rows.push({ kind: "item", id: "compact", label: "Compact", icon: FoldVertical });
  // A watching thread is idle behind its background tasks: this ends them.
  // A stop loses nothing (Continue and Resume follow it), so it stays in the menu's ink: red is for Delete alone.
  if (status === "watching") rows.push({ kind: "item", id: "killBackground", label: "Stop background tasks", icon: StopCircle });
  if (live) rows.push({ kind: "item", id: "stop", label: "Stop", icon: Square });
  rows.push({ kind: "sep" });

  if (facts.bridge) {
    const { on, online, inherited, known } = facts.bridge;
    // Inherited from the parent thread: shown on, switched on the parent.
    rows.push({
      kind: "item",
      id: "mac-bridge",
      label: "Mac bridge",
      // A fact rides the row's end as its hint, as Resources…'s count does: never in brackets in the label.
      ...(on && !online ? { hint: "Offline" } : {}),
      icon: Laptop,
      checked: on,
      disabled: !known || inherited,
      ...(inherited ? { reason: "Set on the parent thread" } : !known ? { reason: "Loading" } : {}),
    });
    if (on) rows.push({ kind: "item", id: "mac-bridge-rules", label: "Mac approvals…", icon: Lock });
  }
  if (facts.dev && (!facts.work || facts.repo)) rows.push({ kind: "item", id: "dev", label: "Dev server", icon: Globe, checked: facts.dev.open });
  // A prototype's way to the page that lists every prototype of its project (docs/LAYOUT.md "Prototypes").
  if (type === "prototype" && facts.projectId && !facts.parentId && !facts.work) rows.push({ kind: "item", id: "prototypes", label: "Prototypes", icon: GalleryHorizontal });
  if (facts.play && !facts.draft) rows.push({ kind: "item", id: "save-play", label: "Save as a play…", icon: ListPlus });
  // Drawn only with something to remove: most threads hold none, and a row that can only be refused is noise.
  if (facts.removable) rows.push({ kind: "item", id: "resources", label: `${cleanUpWord}…`, icon: Blocks, hint: String(facts.removable) });
  // A Work thread with no project (a Work chat of a job, or one in Work Chats) is pinned here too: the host takes the
  // threads it started into its batch (sessions.ts `bringIn`). A Work master is a chat or research thread
  // (docs/agents/work-scope.md), so no other Work type is offered the pin; one that holds it can still lose it.
  if ((facts.work ? facts.master || type === "chat" || type === "research" : !!facts.projectId) && !facts.parentId)
    rows.push({
      kind: "item",
      id: "master",
      label: masterMenuLabel(facts.master),
      icon: Star,
      // The host pins only a thread it knows: a draft becomes one on its first message.
      ...(facts.draft ? { disabled: true, reason: "Send a message first" } : {}),
    });
  // A master fills its batch from here too, so one with no board yet (an
  // empty batch is its transcript alone) can start the first child.
  // A Work master with no project adds its job's threads by hand here: its model takes only its own starts (batch.ts `adoptTool`).
  if ((facts.projectId || facts.work) && !facts.parentId && facts.master && !facts.draft)
    rows.push(
      ...(facts.projectId ? [{ kind: "item", id: "batch-new", label: "New batch thread…", icon: MessageSquarePlus } as const] : []),
      { kind: "item", id: "batch-adopt", label: "Add existing thread…", icon: ListPlus },
    );
  // The rules every thread of the batch obeys, and the steps when they are done (master/RulesDialog.tsx): a master
  // with no project (a Work master in Work Chats) holds them too.
  if (!facts.parentId && facts.master && !facts.draft) rows.push({ kind: "item", id: "batch-rules", label: "Batch rules…", icon: ListChecks });
  // The next master for the same work (master/NewMasterDialog.tsx): its rules, steps, notes and folder carried over.
  // A Work master in Work Chats has no project: its successor starts in the same workspace (R1-S9).
  if ((facts.projectId || facts.work) && !facts.parentId && facts.master && !facts.draft && !facts.jobStarted) rows.push({ kind: "item", id: "master-next", label: "New master from this…", icon: ArrowTurnForward });
  rows.push({ kind: "sep" }, ...facts.moves, { kind: "sep" });

  // A queued thread leaves by leaving the queue (the fleet's Stop on a queued root).
  if (queued) rows.push({ kind: "item", id: "remove-queue", label: "Remove from queue", icon: X });
  else rows.push({ kind: "item", id: "archive", label: "Archive", icon: Archive });
  rows.push({ kind: "item", id: "delete", label: "Delete…", icon: Trash2, danger: true });
  const may = facts.may;
  return tidy(may ? rows.filter((row) => row.kind === "sep" || row.kind === "label" || row.kind === "note" || !THREAD_MENU_METHODS[row.id] || may(THREAD_MENU_METHODS[row.id]!)) : rows);
}
