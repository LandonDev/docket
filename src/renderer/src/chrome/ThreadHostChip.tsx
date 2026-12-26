import { hostMarkMenuIcon } from "./HostGlyph";
import { useEffect, useMemo, useState, type JSX } from "react";
import { useStore } from "zustand";
import type { SessionMovePreview } from "@server/shared/contract-session-move";
import { registry, useEnvironments, useEnvironmentStatuses } from "../lib/connection";
import { copiesOf, ensureLinkedOn, fetchArgs } from "../lib/projectHostChoice";
import { useDraftSeat } from "../lib/workspacePolicy";
import { sessionStore, useQueue, useSessionChrome, useSessionMeta } from "../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { ensureHostFeed, hostFactsStore } from "../lib/hostFacts";
import {
  dismissMoveNotice,
  farComputers,
  moveNoticeException,
  movePreviewParts,
  moveTargets,
  moveThread,
  previewMove,
  useMoveNotices,
  useMoving,
  type MoveTarget,
} from "../lib/threadMove";
import { dialogsChunk } from "../surfaces/chunks";
import { Facts } from "../surfaces/settings/hosts/Facts";
import { retargetDraft, retargetLooseDraft } from "./DraftHostPicker";
import { useToastSync } from "./toastSync";
import { Server } from "./icons";
import { nameInLine } from "../lib/hostWords";
import { hostWords, takesWork } from "@shared/hostState";
import { hostStateNow } from "../lib/hostState";
import type { MenuRow } from "./menuRows";
import { useWorkSessionId } from "../lib/workRow";
import { useLooks } from "../lib/looks";
import { thereTargetsNow } from "../lib/copyThere";
import { openThreadOn, pickedThere, thereSub } from "./CopyThere";

/** The move's confirm rides the dialogs chunk, drawn only once Move is pressed (chrome/dialogs.ts). */
const ConfirmDialog = dialogsChunk.surface("ConfirmDialog");

/**
 * The active thread's host for the thread menu (chrome/ThreadMenu.tsx):
 * the host's name when the window has two or more, and the rows that move
 * the thread to another ("Move to box…"), each disabled with its reason as
 * the row's second line when the thread is busy, a link is down or the key
 * there is not admin. An unsent draft just switches to the other host's
 * copy of its project, and a thread nobody wrote to yet moves at once; only
 * a thread with messages asks first, the confirm saying what the move
 * carries (the branch and its uncommitted changes). `pick` answers the
 * menu's `move:` rows and leaves every other id to the caller.
 */
export function useThreadHost(sessionId: string | null): {
  host: { environmentId: string; name: string } | null;
  movingTo: string | null;
  moves: MenuRow[];
  pick: (id: string) => boolean;
  dialog: JSX.Element | null;
} {
  // Its host, status and first message only: a streamed delta re-renders nothing here.
  const session = useSessionChrome(sessionId ?? "");
  const meta = useSessionMeta(sessionId ?? "");
  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const queue = useQueue(sessionId ?? "");
  const moving = useMoving();
  const { projects, workspaces } = useWorkspaceCatalog();
  // A prototype's looks keep it on its host: the move row says so before the press, not the confirm after it.
  const prototype = session?.threadType === "prototype" && !session.parentId;
  // A draft only one computer can run moves nowhere.
  const seat = useDraftSeat(session && !meta ? session : undefined);
  const looks = useLooks(prototype ? session.environmentId : null, prototype ? session.id : null);
  const [confirm, setConfirm] = useState<{ to: string; name: string } | null>(null);
  // Every other computer of his the box lists: a target too, the box carrying the move (lane N5).
  useEffect(ensureHostFeed, []);
  const rows = useStore(hostFactsStore, (s) => s.rows);
  const ids = useStore(hostFactsStore, (s) => s.ids);
  const far = useMemo(() => farComputers(rows, ids), [rows, ids]);
  const env = session ? environments.find((e) => e.id === session.environmentId) : undefined;
  // A window with one host has nothing to say here.
  if (!session || !sessionId || !env || environments.length < 2) {
    return { host: null, movingTo: null, moves: [], pick: () => false, dialog: null };
  }
  const movingTo = moving.get(sessionId) ?? null;
  const targets = moveTargets(
    {
      id: session.id,
      environmentId: session.environmentId,
      parentId: session.parentId,
      status: session.status,
      busy: session.busy,
      treeHasLiveWork: session.treeHasLiveWork,
      treeHasPaused: session.treeHasPaused,
      draft: !meta,
      queued: queue.length,
      looksPinned: !!looks?.looks.length,
    },
    environments,
    (id) => statuses.get(id) ?? { transport: "offline", lastHello: null },
    !!movingTo,
    heldSentence,
    far,
  );
  const nameOf = (id: string): string => registry.environment(id)?.name ?? targets.find((t) => t.environmentId === id)?.name ?? far.find((c) => c.environmentId === id)?.name ?? id;
  const movingName = movingTo ? nameOf(movingTo) : null;
  // Open on… another computer (lane N6): a thread the server has, in a window there.
  const openOn = meta ? thereSub("open-on", thereTargetsNow("ui.open")) : null;
  const moves = seat?.only ? [] : openOn ? [...moveRows(targets, movingName), openOn] : moveRows(targets, movingName);
  const pick = (id: string): boolean => {
    const openTo = pickedThere("open-on", id);
    if (openTo) {
      openThreadOn(openTo, { id: sessionId, host: sessionStore.hostIdOf(session.environmentId) });
      return true;
    }
    if (!id.startsWith("move:")) return false;
    const to = id.slice("move:".length);
    if (!meta) {
      void retargetDraftTo(sessionId, to, projects, workspaces).catch(() => undefined);
    } else if (session.loaded && !session.blocks.some((b) => b.role === "user")) {
      // Nothing written yet: nothing to carry, nothing to confirm.
      void moveThread(sessionId, to, { toName: nameOf(to) }).catch(() => undefined);
    } else {
      setConfirm({ to, name: nameOf(to) });
    }
    return true;
  };
  const dialog = confirm ? (
    <MoveThreadConfirm sessionId={sessionId} to={confirm.to} toName={confirm.name} fromName={env.name} onClose={() => setConfirm(null)} />
  ) : null;
  return { host: { environmentId: env.id, name: env.name }, movingTo, moves, pick, dialog };
}

/** A computer's one state as a sentence while it cannot take a thread (lib/hostState.ts), else null. */
function heldSentence(id: string): string | null {
  const state = hostStateNow(id);
  return state && !takesWork(state.link) ? hostWords(state).sentence : null;
}

/** The thread menu's move rows: one "Move to the box…" a target, or the one held "Moving to the box…" while a move runs;
 *  a host's name mid-line goes through `nameInLine`. */
export function moveRows(targets: readonly MoveTarget[], movingName: string | null): MenuRow[] {
  if (movingName) return [{ kind: "item", id: "moving", label: `Moving to ${nameInLine(movingName)}…`, icon: Server, disabled: true }];
  return targets.map((t) => ({
    kind: "item",
    id: `move:${t.environmentId}`,
    label: `Move to ${nameInLine(t.name)}…`,
    icon: hostMarkMenuIcon(t.environmentId),
    disabled: !t.ok,
    ...(t.ok ? {} : { reason: t.reason }),
  }));
}

/** The confirm before a thread with messages moves, saying what travels
 *  (`session.move.preview`), its facts one comma run. The move runs inside
 *  the confirm: a refusal is its red line, the result a toast. */
export function MoveThreadConfirm({
  sessionId,
  to,
  toName,
  fromName,
  onClose,
}: {
  sessionId: string;
  to: string;
  toName: string;
  fromName: string;
  onClose: () => void;
}): JSX.Element {
  const [preview, setPreview] = useState<SessionMovePreview | null | "error">(null);
  // A Work thread carries no branch: the confirm says nothing of one, and the host is not asked.
  const work = useWorkSessionId(sessionId);
  useEffect(() => {
    if (work) return;
    let live = true;
    previewMove(sessionId).then(
      (p) => live && setPreview(p),
      () => live && setPreview("error"),
    );
    return () => {
      live = false;
    };
  }, [sessionId, work]);
  return (
    <ConfirmDialog
      title={`Move this thread to ${nameInLine(toName)}?`}
      body={`Its subagents and pages move with it; undo history stays on ${nameInLine(fromName)}.`}
      note={work ? undefined : <Facts parts={movePreviewParts(preview)} />}
      confirmLabel="Move thread"
      onCancel={onClose}
      // The move runs inside the confirm: a refusal is its red line, not a toast.
      onConfirm={async () => {
        await moveThread(sessionId, to, { toastRefusal: false, toName });
      }}
      onDone={onClose}
    />
  );
}

/** An unsent draft onto `to`'s copy of its project, made there when missing, or a chat outside every workspace onto `to`'s home (DraftHostPicker's pick). */
async function retargetDraftTo(
  sessionId: string,
  to: string,
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): Promise<void> {
  const draft = sessionStore.get(sessionId);
  // A chat outside every workspace goes to that host's home, outside every workspace there too.
  if (draft && !draft.projectId && !draft.workspaceId) return retargetLooseDraft(sessionId, to);
  const project = draft?.projectId ? projects.find((p) => p.id === draft.projectId && p.environmentId === draft.environmentId) : undefined;
  if (!project?.linkId) throw new Error("the draft's project is not linked to that host");
  const copy =
    copiesOf(projects, project.linkId).find((c) => c.environmentId === to) ??
    (await (async () => {
      const ws = workspaces.find((w) => w.id === project.workspaceId && w.environmentId === project.environmentId);
      const args = fetchArgs(project, ws);
      return args ? (await ensureLinkedOn(to, args)).project : null;
    })());
  if (!copy) throw new Error("no copy of the project on that host");
  retargetDraft(sessionId, copy);
}

const NOTICE_MS = 8_000;

/** One sonner toast per finished move: "Moved "<title>" to box", with a
 *  second line only when something stayed behind or the move failed, and
 *  then it waits to be read; otherwise it leaves on its own. */
export function MoveToasts(): null {
  useToastSync(
    useMoveNotices(),
    (n) => `move:${n.key}`,
    (toast, n, id) => {
      const done = () => dismissMoveNotice(n.key);
      const description = n.error ? n.error.split("\n")[0] : moveNoticeException(n);
      const title = n.error ? `Couldn't move "${n.title}" to ${nameInLine(n.toName)}` : `Moved "${n.title}" to ${nameInLine(n.toName)}`;
      const show = n.error ? toast.error : toast;
      show(title, { id, description: description ?? undefined, duration: description ? Infinity : NOTICE_MS, closeButton: !!description, onDismiss: done, onAutoClose: done });
    },
    (n) => JSON.stringify([n.title, n.toName, !!n.error, n.error ? n.error.split("\n")[0] : moveNoticeException(n)]),
  );
  return null;
}
