import { projectLabel, repoOfRow } from "../lib/projectLabel";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionPage } from "@shared/wire";
import { unsentNotes, type Look } from "@shared/looks";
import { Bone, Region } from "@renderer/components/bones";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { HeldTip } from "@renderer/components/heldTip";
import { TruncateTip } from "@renderer/components/tip";
import { DesignSystemDialog } from "../chrome/DesignSystemDialog";
import { GalleryHorizontal } from "../chrome/icons";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { registry } from "../lib/connection";
import { useHostHeld } from "../lib/connection/degraded";
import { dayTime } from "../lib/duration";
import { useLinkMay } from "../lib/linkMay";
import { buildLook, loadProjectLooks, looksHeld, sendLookNotes, useLooksVersion } from "../lib/looks";
import { usePageEscape } from "../lib/pageEscape";
import { IS_MAC } from "../lib/platform";
import { useSessionMetasNamed, useWanted } from "../lib/tcserver/store";
import type { SessionMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { actionFailed } from "../lib/threadActionToast";
import type { PrototypesPlace } from "../stores/shell";
import { FailLine, rawError } from "./FailLine";
import { Facts } from "./settings/hosts/Facts";
import { EmptyState } from "./SurfaceSkeleton";
import type { NotesTarget } from "./threads/prototype/LookNotes";
import type { LookActions } from "./threads/prototype/LookParts";
import { placeRows, roundsWords, type PlaceRow, type PlaceThread } from "./threads/prototype/placeModel";
import { RoundsGrid } from "./threads/prototype/RoundsGrid";
import { sendNotesWords } from "./threads/prototype/stageModel";
import { requestLookStage } from "./threads/prototype/stageRequest";

/**
 * Prototypes (docs/LAYOUT.md "Prototypes"): every prototype thread of one
 * project and its looks on one page, over the thread area as Masters and
 * the Inbox are. The thread with the newest look leads. Each is its title,
 * one line of facts (its state in its own words, who started it, when) and
 * its looks as the thread's own board draws them: rounds newest first, a
 * picked look in the selection's edge with Open build, Build this on the
 * rest. A press on a look opens its thread with that look on the stage.
 *
 * The threads are the window's own (the session store); their looks are one
 * read a host (`looks.list`), kept current by the `looks` push.
 */

/** The page's column: a document's inset, wide enough for four looks across. */
const COLUMN = "mx-auto w-full max-w-5xl px-8 @max-[36rem]/prototypes:px-4";

type Read = { state: "loading" } | { state: "ready" } | { state: "failed"; why: string; /** his Retry's read is out */ retrying?: boolean };

/** Every archived root prototype of one project on one computer, walked page by page where its link pages them: the window's own list holds none of them. */
async function archivedPrototypes(environmentId: string, projectId: string): Promise<PlaceThread[]> {
  const link = registry.linkOf(environmentId);
  const all: PlaceThread[] = [];
  let cursor: string | null = null;
  for (;;) {
    const answer: SessionMeta[] | SessionPage = await link.request<SessionMeta[] | SessionPage>("session.list", cursor ? { archived: true, projectId, cursor } : { archived: true, projectId });
    const page = Array.isArray(answer) ? answer : answer.sessions;
    for (const meta of page) if (meta.threadType === "prototype" && !meta.parentId) all.push({ ...meta, environmentId } as PlaceThread);
    cursor = Array.isArray(answer) ? null : answer.cursor;
    if (!cursor) return all;
  }
}

/**
 * The page's rows: the window's own threads, then the archived ones it does not hold, one a thread. `version` is the
 * store's word that a thread's looks moved (`looksHeld` reads what it counts), so a caller that keeps the answer
 * keeps it by that too.
 */
function rowsOf(metas: readonly SessionMeta[], archived: readonly PlaceThread[], projectIds: ReadonlySet<string>, _version: number): PlaceRow[] {
  const titles = new Map(metas.map((meta) => [meta.id, meta.title]));
  const threads = new Map<string, PlaceThread>();
  for (const thread of [...(metas as readonly PlaceThread[]), ...archived]) {
    const id = `${thread.environmentId} ${thread.id}`;
    if (!threads.has(id)) threads.set(id, thread);
  }
  return placeRows([...threads.values()], (thread) => looksHeld(thread.environmentId, thread.id), projectIds, (id) => titles.get(id) ?? null);
}

export function PrototypesView({
  place,
  besideRail = false,
  onClose,
  onToggleSidebar,
  onOpenSession,
}: {
  place: PrototypesPlace;
  besideRail?: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  // The dialog over the page keeps Escape for itself.
  usePageEscape(onClose, { fields: "blur", enabled: !editing });
  const catalog = useWorkspaceCatalog();
  const project = catalog.projects.find((each) => each.id === place.projectId);
  const workspace = catalog.workspaces.find((each) => each.id === project?.workspaceId);
  // A project linked across hosts is one project here: each copy is asked on its own computer, and their threads are
  // listed together.
  const linkId = project?.linkId;
  const copies = useMemo(() => {
    // Where the repo is the project, its page holds every prototype in it, on every copy of the repo.
    const repo = project && repoOfRow(project, catalog.workspaces);
    const repos = repo ? catalog.workspaces.filter((each) => each === repo || (!!repo.linkId && each.linkId === repo.linkId)) : [];
    const linked = repo ? catalog.projects.filter((each) => repos.some((w) => w.id === each.workspaceId && w.environmentId === each.environmentId)) : linkId ? catalog.projects.filter((each) => each.linkId === linkId) : [];
    const all = [{ projectId: place.projectId, environmentId: place.environmentId }, ...linked.map((each) => ({ projectId: each.id, environmentId: each.environmentId }))];
    return [...new Map(all.map((each) => [`${each.environmentId} ${each.projectId}`, each])).values()];
  }, [catalog.projects, catalog.workspaces, project, linkId, place.projectId, place.environmentId]);
  const copiesKey = copies.map((each) => `${each.environmentId} ${each.projectId}`).join("\n");
  const projectIds = useMemo(() => new Set(copiesKey.split("\n").map((line) => line.split(" ")[1])), [copiesKey]);
  const metas = useSessionMetasNamed();
  const [archived, setArchived] = useState<PlaceThread[]>([]);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const asks = copiesKey.split("\n").map((line) => line.split(" ") as [string, string]);
    // Each copy is its own read: a computer out of reach fails alone, and the others' prototypes still show.
    void Promise.allSettled(
      asks.map(async ([environmentId, projectId]) => {
        const [, old] = await Promise.all([loadProjectLooks(environmentId, projectId), archivedPrototypes(environmentId, projectId)]);
        return old;
      }),
    ).then((reads) => {
      if (!live) return;
      setArchived(reads.flatMap((each) => (each.status === "fulfilled" ? each.value : [])));
      const failed = reads.find((each) => each.status === "rejected");
      setRead(failed ? { state: "failed", why: rawError(failed.reason) } : { state: "ready" });
    });
    return () => {
      live = false;
    };
  }, [copiesKey, attempt]);

  const version = useLooksVersion();
  const rows = rowsOf(metas, archived, projectIds, version);
  // Each row names the thread it came from.
  useWanted(rows.map((row) => row.thread.masterId ?? row.thread.startedBy));

  const open = useCallback(
    (sessionId: string, lookId?: string) => {
      if (lookId) requestLookStage(sessionId, lookId);
      onClose();
      onOpenSession(sessionId);
    },
    [onClose, onOpenSession],
  );
  const mayEdit = useLinkMay(place.environmentId, "workspace.setDesignSystem");
  const editHeld = useHostHeld(workspace?.environmentId ?? place.environmentId);
  const retry = useCallback(() => {
    // His press keeps the failed line, its Retry spinning, until the answer replaces it: never bones for it (R3-O1).
    setRead((now) => (now.state === "failed" ? { ...now, retrying: true } : now));
    setAttempt((n) => n + 1);
  }, []);
  return (
    <>
      <PrototypesPage
        name={project ? projectLabel(project, catalog.workspaces) : ""}
        rows={rows}
        read={read}
        onRetry={retry}
        onOpen={open}
        system={workspace && workspace.kind !== "work" ? { name: workspace.designSystem?.name ?? null, onEdit: mayEdit ? () => setEditing(true) : undefined, held: editHeld } : null}
        header={{ besideRail, onClose, onToggleSidebar }}
      />
      {editing && workspace ? <DesignSystemDialog workspace={workspace} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

export type PrototypesRead = Read;

/** The page, drawn from its rows: what the connected view above reads, a preview and a test hand it. */
export function PrototypesPage({
  name,
  rows,
  read,
  onRetry,
  onOpen,
  system,
  header,
  now,
}: {
  /** The project's name, beside the page's. */
  name: string;
  rows: readonly PlaceRow[];
  read: Read;
  onRetry: () => void;
  onOpen: (sessionId: string, lookId?: string) => void;
  /** The workspace's design system by name (null: none set), and the press that edits it where this key may; null for a place with none to set. */
  system: { name: string | null; onEdit?: () => void; held?: string | null } | null;
  header?: { besideRail?: boolean; onClose?: () => void; onToggleSidebar?: () => void };
  now?: number;
}) {
  const { besideRail = false, onClose, onToggleSidebar } = header ?? {};
  // One clock for the page's times, read when its rows change: a new look is the moment the times are read again.
  const clock = useMemo(() => {
    void rows;
    return now ?? Date.now();
  }, [rows, now]);
  return (
    <div role="region" aria-label="Prototypes" data-prototypes className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      <div className="flex h-10 shrink-0 items-center border-b border-border select-none" data-tauri-drag-region="deep">
        {IS_MAC && !besideRail && onClose ? <div className="w-[78px] shrink-0" /> : null}
        {besideRail || !onClose || !onToggleSidebar ? null : <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />}
        <h1 className="m-0 flex min-w-0 flex-1 items-baseline gap-2 px-3 text-[13px] font-medium">
          <GalleryHorizontal aria-hidden className="size-3.5 shrink-0 self-center text-muted-foreground" />
          <span className="shrink-0">Prototypes</span>
          {/* The workspace beside the page's name, in the name's own size and weight: its ink alone says which is which. */}
          {name ? <span className="min-w-0 truncate text-muted-foreground">{name}</span> : null}
        </h1>
        {IS_MAC || !onClose ? null : <WindowControls />}
      </div>
      <div className="@container/prototypes min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className={`${COLUMN} flex flex-col gap-8 pt-6 pb-16`}>
          {system ? (
            <p data-design-system className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{system.name ? `New looks use ${system.name}` : "No design system is set for this workspace"}</span>
              {system.onEdit ? (
                <HeldTip held={system.held ?? null}>
                  <Button variant="ghost" size="xs" disabled={!!system.held} onClick={system.onEdit}>
                    {system.name ? "Edit…" : "Set up…"}
                  </Button>
                </HeldTip>
              ) : null}
            </p>
          ) : null}
          {read.state === "failed" ? (
            <div className="flex items-center gap-2">
              <FailLine words="Couldn't load prototypes" detail={read.why} />
              <Button variant="ghost" size="xs" disabled={!!read.retrying} focusableWhenDisabled={!!read.retrying} className="aria-disabled:opacity-50" onClick={onRetry}>
                <BusyLabel busy={!!read.retrying} label="Retry" />
              </Button>
            </div>
          ) : null}
          <Region loading={read.state === "loading" && rows.length === 0} label="Loading prototypes" bones={() => <PrototypeSample />}>
            {rows.length === 0 ? (
              read.state === "ready" ? (
                <div className="grid min-h-64 place-items-center">
                  <EmptyState title="No prototypes yet" line="Looks from this project's prototype threads show here" />
                </div>
              ) : null
            ) : (
              <div className="flex flex-col gap-8">
                {rows.map((row) => (
                  <PrototypeSection key={`${row.thread.environmentId} ${row.thread.id}`} row={row} now={clock} onOpen={onOpen} />
                ))}
              </div>
            )}
          </Region>
        </div>
      </div>
    </div>
  );
}

/** One prototype thread: its title, its facts, its looks. */
function PrototypeSection({ row, now, onOpen }: { row: PlaceRow; now: number; onOpen: (sessionId: string, lookId?: string) => void }) {
  const { thread, doc } = row;
  const environmentId = thread.environmentId;
  const [building, setBuilding] = useState<string | null>(null);
  const mayBuild = useLinkMay(environmentId, "looks.build");
  const mayNote = useLinkMay(environmentId, "looks.note");
  const held = useHostHeld(environmentId);
  const build = (look: Look): void => {
    if (building) return;
    setBuilding(look.id);
    void buildLook(environmentId, thread.id, look)
      .catch((err: unknown) => actionFailed("start the build", look.title, err))
      .finally(() => setBuilding(null));
  };
  const actions: LookActions = { environmentId, sessionId: thread.id, building, picks: doc.picks, mayBuild, held, onBuild: build, onOpenBuild: (threadId) => onOpen(threadId) };
  const target: NotesTarget = { environmentId, sessionId: thread.id, may: mayNote, held };
  const title = thread.title || "Prototype";
  // Notes written here wait as they do in the thread: the same press sends them, at the end of the thread's own line.
  const unsent = unsentNotes(doc).length;
  const [sending, setSending] = useState(false);
  // A send would bring an archived thread back, and the host refuses it: he restores the thread first.
  const sendHeld = held ?? (thread.archived ? "Restore this thread to send notes" : null);
  const send = (): void => {
    if (sending) return;
    setSending(true);
    void sendLookNotes(environmentId, thread.id)
      .catch((err: unknown) => actionFailed("send your notes to", title, err))
      .finally(() => setSending(false));
  };
  return (
    <section data-prototype={thread.id} aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col">
        <div className="flex h-6 min-w-0 items-center gap-2">
          <TruncateTip text={title}>
            <Button variant="link" className="h-6 min-w-0 justify-start px-0 text-sm font-semibold" onClick={() => onOpen(thread.id)}>
              <span className="min-w-0 truncate">{title}</span>
            </Button>
          </TruncateTip>
          <span className="min-w-0 flex-1" />
          {unsent > 0 && mayNote ? (
            <HeldTip held={sendHeld}>
              <Button variant="secondary" size="xs" className="shrink-0" disabled={!!sendHeld} aria-busy={sending || undefined} onClick={send}>
                <BusyLabel busy={sending} label={sendNotesWords(unsent)} busyLabel="Sending…" />
              </Button>
            </HeldTip>
          ) : null}
        </div>
        <Facts
          className="text-xs text-muted-foreground"
          parts={[row.line, roundsWords(row.rounds), row.from ? `from ${row.from}` : null, thread.archived ? "archived" : null, row.at ? dayTime(row.at, now) : null]}
        />
      </div>
      <RoundsGrid doc={doc} looks={doc.looks} actions={actions} target={target} onOpenLook={(look) => onOpen(thread.id, look.id)} />
    </section>
  );
}

/** The page's bones: one thread's head and a row of looks, drawn from a sample. */
function PrototypeSample() {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col">
        <span className="h-6 text-sm/6 font-semibold">Menu looks for the board</span>
        <span className="text-xs text-muted-foreground">Showing you 4 looks, from the master, 2:02 PM</span>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-x-4 gap-y-6">
        {["Head", "Feed", "Two modes"].map((title) => (
          <li key={title} className="flex min-w-0 flex-col gap-2">
            <Bone className="aspect-[16/10] w-full rounded-lg" />
            <div className="flex flex-col gap-0.5">
              <span className="h-6 text-[13px]/6 font-medium">A {title}</span>
              <span className="text-xs/4 text-muted-foreground">One line on what sets this look apart from the rest</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
