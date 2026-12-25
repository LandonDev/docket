import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { devPane, useDevPane } from "../lib/devPane";
import { hasOpenedRepo, useWorkRepo } from "../lib/openedRepos";
import { linkMay } from "../lib/linkMayCore";
import { hostsHeld } from "./hostOffline";
import { useDevRunning, useDevServable } from "../lib/devServers";
import { bridgeableEnvironment, loadThreadBridge, setThreadBridge, useThreadBridge } from "../lib/macBridge";
import { useMasterIds } from "../lib/masterThread";
import * as commands from "../lib/tcserver/commands";
import { sessionStore } from "../lib/tcserver/store";
import { workPlayPort } from "../lib/workSwitch";
import { useProjects, useWorkspaces } from "../lib/tcserver/workspaces";
import { isWorkSession } from "../lib/workRow";
import { everyTypeAt } from "../lib/workspacePolicy";
import type { ThreadRules } from "@server/shared/rules";
import { JOB_ADOPT_FEATURE } from "@shared/moveFeature";
import { registry } from "../lib/connection/registry";
import type { SessionMeta, ThreadType } from "../lib/tcserver/types";
import { continueTargetOf, THREAD_MENU_METHODS, threadMenuRows, treeFactsOf, type ThreadMenuExtra } from "../lib/threadMenu";
import { isRemovable, loadThreadResources, startThreadResources, useThreadResources } from "../lib/threadResources";
import { leafIds } from "../lib/layout";
import { actionFailed } from "../lib/threadActionToast";
import { shortcutFor } from "../lib/settings";
import { workspaceTabsStore } from "../stores/workspace";
import { headerStore } from "../stores/header";
import { shell } from "../stores/shell";
import { planCloseFocused } from "../lib/workspaceTabGroups";
import { workspaceActions } from "../stores/workspaceActions";
import { SessionActionsContext } from "../surfaces/threadChat";
import { dialogsChunk, threadTuneChunk } from "../surfaces/chunks";
import { THREAD_LABELS } from "../surfaces/threads/threadTypes";
import { goalDialog } from "./GoalDialog";
import type { MenuRow } from "./menuRows";
import { useThreadHost } from "./ThreadHostChip";

/**
 * The one place a thread menu's picks happen and its dialogs mount
 * (lib/threadMenu.ts is the list). A surface gives `rowsFor` to its
 * `RowsMenu` or `RowsContextMenu`, calls `onOpenChange` when the menu opens
 * (that loads the Mac bridge's state and the resources the rows read, and
 * names the thread whose host moves and dialogs follow), routes `onPick`,
 * and renders `dialogs` once.
 *
 * Rename is the surface's (inline on the tab and the rail); without an
 * `onRename` it opens RenameThreadDialog. Delete confirms here. Archive asks
 * through the shared command only when the host finds work in the batch.
 */
export type ThreadMenuHandlers = {
  onRename?: (id: string) => void;
  onOpen?: (id: string) => void;
  onNewPass?: (id: string) => void;
  onArchive?: (id: string) => void;
  /** Its promise is the confirm's: a refusal is the dialog's red line. */
  onDelete?: (id: string) => void | Promise<void>;
  /** The Type rows (App's onThreadTypeChange); the chat's context by default. */
  onSetType?: (id: string, threadType: ThreadType) => void;
  /** The options dialog's save (App's, which also updates its own copy). */
  onSetRules?: (id: string, rules: ThreadRules | null) => void;
  /** A thread the surface knows before the store does (a board row the host's answer named). */
  metaFor?: (id: string) => SessionMeta | null;
};

export type ThreadMenuApi = {
  rowsFor: (id: string, extra?: ThreadMenuExtra) => MenuRow[];
  onOpenChange: (id: string | null, open: boolean) => void;
  onPick: (id: string, pick: string) => void;
  dialogs: ReactNode;
};

/** The harnesses that keep a goal (claude /goal, codex thread/goal/set). */
const GOAL_HARNESSES: ReadonlySet<string> = new Set(["claude", "codex"]);

type Dialog = { kind: "tune" | "delete" | "bridge" | "resources" | "rename" | "batch-new" | "batch-adopt" | "batch-rules" | "master-next"; id: string };

// The dialogs a pick opens, through the dialogs chunk: mounted only while open.
const BatchAddDialog = dialogsChunk.surface("BatchAddDialog");
const MasterRulesDialog = dialogsChunk.surface("MasterRulesDialog");
const NewMasterDialog = dialogsChunk.surface("NewMasterDialog");
const ThreadResourcesDialog = dialogsChunk.surface("ThreadResourcesDialog");
const MacBridgeRulesDialog = dialogsChunk.surface("MacBridgeRulesDialog");
const RenameThreadDialog = dialogsChunk.surface("RenameThreadDialog");
const DeleteThreadDialog = dialogsChunk.surface("DeleteThreadDialog");
const TuneDialog = threadTuneChunk.surface("TuneDialog");

/** The focused pane of the tab on screen, when it is not this thread's own. */
function sidePane(id: string): string | null {
  const state = workspaceTabsStore.getState();
  const pane = state.tabs.find((tab) => tab.id === state.activeTabId)?.focusedId ?? null;
  return pane && pane !== id ? pane : null;
}

/** Close tab's fact: the thread has a tab it can close (planCloseFocused: never the strip's
 *  last); split when it shares it, ⌘W's caps when it is the focused pane. */
function closeFact(id: string): { split: boolean; shortcut?: string } | undefined {
  const state = workspaceTabsStore.getState();
  const tab = state.tabs.find((t) => leafIds(t.layout).includes(id));
  if (!tab || planCloseFocused(tab, headerStore.getState().stripTabs).kind === "none") return undefined;
  const focused = state.activeTabId === tab.id && tab.focusedId === id;
  return { split: leafIds(tab.layout).length > 1, ...(focused ? { shortcut: shortcutFor("Panes", "Close") } : {}) };
}

function titleOf(id: string): string {
  return (sessionStore.get(id)?.title ?? sessionStore.metaOf(id)?.title) || "Untitled";
}

/** The Dev server row (docs/box.md "Dev servers on the box"): offered when a
 *  host can serve the thread's project or one of its servers runs; it opens
 *  and closes the Dev servers pane and never starts anything. */
export function useThreadDevServer(sessionId: string | null): { open: boolean } | null {
  // The thread's project and host only: a streaming turn must not re-render the menu's owner.
  const repo = useWorkRepo(sessionId);
  const own = useSyncExternalStore(sessionStore.subscribe, () => {
    const t = sessionId ? (sessionStore.get(sessionId) ?? sessionStore.metaOf(sessionId)) : undefined;
    return t?.projectId ? `${t.environmentId}|${t.projectId}` : "";
  });
  const where = repo ? `${repo.environmentId}|${repo.projectId ?? ""}` : own;
  const [environmentId, projectId] = where.split("|");
  const project = useProjects().find((p) => p.id === projectId && p.environmentId === environmentId);
  const servable = useDevServable(project);
  const running = useDevRunning(project?.id);
  const open = useDevPane((s) => s.open);
  return project && (servable || running) ? { open } : null;
}

/** A master a job's thread started: followed from the job where its mark names none, and on a computer from before such
 *  a master could be followed (`threads.adoptJob` came with that). The mark is read here as `projectThread` reads it: Work's files stay out of the first paint. */
const jobStarted = (meta: SessionMeta | null): boolean =>
  meta?.linkFrom?.by === "thread" && !(meta.linkFrom.projectSector !== undefined && registry.statusOf(meta.environmentId).lastHello?.features?.includes(JOB_ADOPT_FEATURE));

export function useThreadMenu(handlers: ThreadMenuHandlers = {}): ThreadMenuApi {
  const latest = useRef(handlers);
  // The latest handlers, written after render (the React Compiler's rule).
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const actions = useContext(SessionActionsContext);
  const metaOf = (id: string): SessionMeta | null => sessionStore.metaOf(id) ?? latest.current.metaFor?.(id) ?? null;
  // The thread the menu was last opened for: its bridge, resources and moves.
  const [target, setTarget] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const bridgeState = useThreadBridge(target ?? undefined);
  const resources = useThreadResources(target ?? undefined);
  const host = useThreadHost(target);
  const dev = useThreadDevServer(target);
  const masterIds = useMasterIds();
  const workspaces = useWorkspaces();
  useEffect(() => startThreadResources(), []);

  const rowsFor = (id: string, extra?: ThreadMenuExtra): MenuRow[] => {
    const session = sessionStore.get(id);
    const meta = session ? null : metaOf(id);
    const t = session ?? meta;
    if (!t) return [];
    const own = id === target;
    const environmentId = t.environmentId;
    // Every root thread of a goal harness: the app's one dialog answers it.
    const goal = !t.parentId && GOAL_HARNESSES.has(session?.harness ?? meta?.provider ?? "") ? !!(session?.goal ?? metaOf(id)?.goal) : null;
    // The host away holds every verb that goes to it, its state the reason; the window's own rows stay (D5).
    const held = hostsHeld([environmentId]);
    const rows = threadMenuRows(
      {
        status: t.status ?? "idle",
        renameDialog: !latest.current.onRename,
        // The tree's facts as its root last published them: a subagent's own copy can be a push behind.
        ...treeFactsOf(id, (each) => sessionStore.get(each) ?? metaOf(each)),
        threadType: t.threadType ?? null,
        projectId: t.projectId ?? null,
        parentId: t.parentId ?? null,
        master: masterIds.has(id),
        jobStarted: jobStarted(metaOf(id)),
        resources: own ? resources.length : 0,
        removable: own ? resources.filter(isRemovable).length : 0,
        goal,
        bridge:
          own && bridgeableEnvironment(environmentId)
            ? { on: !!bridgeState?.macPeer, online: !!bridgeState?.online, inherited: !!bridgeState?.inherited, known: !!bridgeState }
            : undefined,
        moves: own ? host.moves : [],
        side: !!sidePane(id),
        close: actions?.onCloseTab ? closeFact(id) : undefined,
        dev: own ? dev : null,
        repo: hasOpenedRepo(id),
        draft: sessionStore.isDraft(id),
        play: t.scope === "work" && !!t.workspaceId && !t.parentId && !!workPlayPort.get()?.maySave(environmentId),
        work: isWorkSession(t, workspaces),
        everyType: everyTypeAt({ environmentId, workspaceId: t.workspaceId, projectId: t.projectId, scope: t.scope }),
        // Read when the menu opens (rows are built then): a row the key may not use is not drawn (D5, boards-03).
        may: (method) => linkMay(environmentId, method),
      },
      extra,
    );
    return held ? rows.map((row) => (row.kind === "item" && THREAD_MENU_METHODS[row.id] ? { ...row, disabled: true, reason: held } : row)) : rows;
  };

  const onOpenChange = useCallback((id: string | null, open: boolean) => {
    if (!open || !id) return;
    setTarget(id);
    const env = sessionStore.get(id)?.environmentId ?? sessionStore.metaOf(id)?.environmentId;
    // The master above, archived or not, is where a master's rules and recipe come from: here before its dialogs open.
    sessionStore.want([metaOf(id)?.masterId ?? ""]);
    if (env && bridgeableEnvironment(env)) void loadThreadBridge(env, id);
    void loadThreadResources(id);
  }, []);

  /** A pick that failed on the host says so, with the thread it was for and why. */
  const quiet = (run: Promise<unknown>, verb: string, id: string) => void run.catch((err) => actionFailed(verb, titleOf(id), err));
  const onPick = (id: string, pick: string) => {
    const h = latest.current;
    if (id === target && host.pick(pick)) return;
    if (pick.startsWith("type:")) {
      const type = pick.slice("type:".length) as ThreadType;
      if (h.onSetType) h.onSetType(id, type);
      else if (actions) actions.onThreadTypeChange(id, type);
      else quiet(commands.retype(id, type), "change its type", id);
    } else if (pick === "rename") (h.onRename ? h.onRename(id) : setDialog({ kind: "rename", id }));
    else if (pick === "open") h.onOpen?.(id);
    else if (pick === "close-tab") actions?.onCloseTab?.(id);
    else if (pick === "side") {
      const pane = sidePane(id);
      if (pane) workspaceActions.dropThread(id, pane, "right");
    }
    else if (pick === "new-pass") h.onNewPass?.(id);
    else if (pick === "tune") setDialog({ kind: "tune", id });
    else if (pick === "goal") goalDialog.open(id);
    else if (pick === "pause") quiet(commands.pause(id), "pause it", id);
    // In a tree its root says is paused, Continue is the tree's Resume, through the root.
    else if (pick === "resume") quiet(commands.resume(continueTargetOf(id, (each) => sessionStore.get(each) ?? sessionStore.metaOf(each))), "resume it", id);
    else if (pick === "compact") quiet(commands.compact(id), "compact it", id);
    else if (pick === "killBackground") quiet(commands.killBackground(id), "stop its background tasks", id);
    // This thread and what it started: a subagent's Stop never stops its parent.
    else if (pick === "stop") quiet(commands.interrupt(id, { subtree: true }), "stop it", id);
    else if (pick === "start-now") quiet(commands.startNow(id), "start it", id);
    else if (pick === "master") quiet(commands.setMaster(id, !masterIds.has(id)), masterIds.has(id) ? "remove it as master" : "make it master", id);
    else if (pick === "batch-new" || pick === "batch-adopt" || pick === "batch-rules" || pick === "master-next") setDialog({ kind: pick, id });
    else if (pick === "mac-bridge") {
      const env = sessionStore.get(id)?.environmentId ?? sessionStore.metaOf(id)?.environmentId;
      if (env) quiet(setThreadBridge(env, id, !bridgeState?.macPeer), "change its Mac bridge", id);
    } else if (pick === "mac-bridge-rules") setDialog({ kind: "bridge", id });
    else if (pick === "resources") setDialog({ kind: "resources", id });
    else if (pick === "dev") devPane.toggle();
    else if (pick === "prototypes") {
      const meta = sessionStore.get(id) ?? metaOf(id);
      if (meta?.projectId) shell.openPrototypes({ projectId: meta.projectId, environmentId: meta.environmentId });
    }
    else if (pick === "save-play") workPlayPort.get()?.save({ environmentId: (sessionStore.get(id) ?? metaOf(id))!.environmentId, sessionId: id });
    else if (pick === "remove-queue") {
      const env = metaOf(id)?.environmentId ?? sessionStore.get(id)?.environmentId;
      // The answer names a refused id as failed, with why: that is a failure too.
      if (env)
        quiet(
          commands.sessionBatch(env, "stop", [id]).then((r) => {
            const failed = r?.failed?.[0];
            if (failed) throw new Error(failed.error);
          }),
          "remove it from the queue",
          id,
        );
    }
    else if (pick === "archive") {
      if (h.onArchive) h.onArchive(id);
      else quiet(commands.archive(id, true), "archive it", id);
    } else if (pick === "delete") setDialog({ kind: "delete", id });
  };

  const close = () => setDialog(null);
  const session = dialog ? sessionStore.get(dialog.id) : undefined;
  let dialogs: ReactNode = null;
  if (dialog?.kind === "rename") {
    dialogs = <RenameThreadDialog sessionId={dialog.id} title={titleOf(dialog.id)} onClose={close} />;
  } else if (dialog?.kind === "tune" && session) {
    const id = dialog.id;
    dialogs = (
      <TuneDialog
        environmentId={session.environmentId}
        title={`${THREAD_LABELS[session.threadType ?? "chat"]} options`}
        thread={titleOf(id)}
        initial={session.threadRules}
        workspaceId={session.workspaceId ?? null}
        onCancel={close}
        onSave={(rules) => {
          close();
          const save = latest.current.onSetRules;
          if (save) save(id, rules);
          else quiet(commands.setThreadRules(id, rules), "save its options", id);
        }}
      />
    );
  } else if (dialog?.kind === "bridge") {
    dialogs = <MacBridgeRulesDialog sessionId={dialog.id} title={titleOf(dialog.id)} onClose={close} />;
  } else if (dialog?.kind === "resources") {
    dialogs = <ThreadResourcesDialog sessionId={dialog.id} title={titleOf(dialog.id)} onClose={close} />;
  } else if (dialog?.kind === "batch-rules") {
    dialogs = <MasterRulesDialog masterId={dialog.id} onClose={close} />;
  } else if (dialog?.kind === "master-next") {
    dialogs = <NewMasterDialog masterId={dialog.id} onClose={close} />;
  } else if (dialog?.kind === "batch-new" || dialog?.kind === "batch-adopt") {
    dialogs = <BatchAddDialog masterId={dialog.id} kind={dialog.kind === "batch-new" ? "new" : "adopt"} onClose={close} />;
  } else if (dialog?.kind === "delete") {
    const id = dialog.id;
    dialogs = (
      <DeleteThreadDialog
        title={titleOf(id)}
        status={metaOf(id)?.status ?? session?.status}
        onCancel={close}
        onDone={close}
        // The confirm waits for the answer: a refusal stays in the dialog as its red line.
        onConfirm={async () => {
          const h = latest.current;
          if (h.onDelete) await h.onDelete(id);
          else await commands.remove(id);
        }}
      />
    );
  }

  return {
    rowsFor,
    onOpenChange,
    onPick,
    dialogs: (
      <>
        {host.dialog}
        {dialogs}
      </>
    ),
  };
}
