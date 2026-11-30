import { Activity, Component, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SectorKey } from "@shared/work";
import type { LifeosStateName } from "@shared/contract-work-lifeos";
import { HostLinkLine, linkDownWords, useHostLinkDown } from "./hostLinkDown";
import { BusyLabel, Button } from "../../components/ui/button";
import { EmptyState, SurfaceSkeleton } from "../../surfaces/SurfaceSkeleton";
import { loadToast } from "../../components/ui/toaster";
import { useWorkspaceCatalog, useWorkspaces } from "../../lib/tcserver/workspaces";
import { nameInLine } from "../../lib/hostWords";
import { openWorkView, setKeptFrames, useWorkHosts, useWorkView } from "../../lib/workSwitch";
import { dropStale, hostStamp, nextExpiry, showPlace, type KeptPlace } from "../../lib/keptPlaces";
import { useEnvironmentStatuses } from "../../lib/connection";
import { useSelectedWorkspaceIds } from "../../stores/project";
import { StatusMark } from "../../components/ui/status";
import { viewChunksAfter, WORK_VIEWS, type WorkViewId, type WorkViewModule, type WorkViewProps } from "../views/registry";
import { preloadInTurn } from "../../lib/lazyChunk";
import { registry } from "../../lib/connection";
import { isSilence, KeptRegion, lifeosHostName, reopenLifeos, sessionFailure, sessionWords, useKeptRegion, useLifeosSession, useLifeosStatus } from "./lifeos";
import { startThreadAbout } from "./WorkColumn";
import { openWorkSettings } from "./open";
import { DOWN_PRESS_LABEL, useDownPress } from "./lifeosDown";
import { retryLink } from "./linkRetry";
import { useHostLive } from "./lifeosLive";
import { DownEmpty } from "./DownEmpty";
import { OFFLINE_WORDS, useComputerOffline } from "../tasks/offline";
// The sign-in dialog Connections uses, loaded on the press: a view's sign-in opens it in place, never a page without it.
import { SignInFor } from "./DownSignIn";
import { clockTime } from "../../lib/duration";
import { workErrorWords } from "../../lib/workErrorWords";

/**
 * The main pane while one of a Work workspace's views is open (App mounts it
 * over the thread panes, under the strip): the view's 40px header (its glyph,
 * its name, the controls the view's chunk puts there; none for a view that
 * draws its own head, as Mail does), then the view, which
 * reads LifeOS through the workspace's own sector. Signed out it is one
 * sign-in; unreachable, one state line over what was last shown; while the
 * host says LifeOS is connecting, one named wait in the body's place, no
 * press. While the view's chunk loads it is the bones its def draws (`bones`: Mail's list beside its pane, a meeting's or
 * a project's page), else a column of rows; a view that throws (a LifeOS
 * read refused) is its own error with Retry, never the window's.
 */
export function WorkViewSurface() {
  const open = useWorkView();
  const workspace = useWorkspaces().find((w) => w.id === open?.workspaceId);
  // The window moved to another workspace (or the Work Chats): this one's view goes with it.
  const selected = useSelectedWorkspaceIds();
  const elsewhere = !!open && !selected?.includes(open.workspaceId);
  useEffect(() => {
    if (elsewhere) openWorkView(null);
  }, [elsewhere]);
  // Docs lives in Files now: a way in that still names it (a window's kept view, a hit or a notice from a host a
  // release behind) opens the document in a Files tab, or the LifeOS place, and Files shows.
  const docs = open?.view === "docs" && workspace ? open : null;
  useEffect(() => {
    if (!docs || !workspace) return;
    const at = { id: workspace.id, environmentId: workspace.environmentId };
    void import("../files/openFrom").then(({ filesOfDocs, openInFiles }) =>
      openInFiles(at, filesOfDocs(docs.doc)).catch((err: unknown) => {
        openWorkView({ workspaceId: at.id, view: "files" });
        const name = registry.environment(at.environmentId)?.name;
        void loadToast().then((toast) => toast.error("It did not open", { description: workErrorWords(err, name ? { host: nameInLine(name) } : {}) || undefined }));
      }),
    );
    // Taken once per way in: the view it names changes as soon as Files shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs]);
  // A view no release has any more (a kept record, a host ahead or behind) falls back to the thread, quietly.
  const def = open ? WORK_VIEWS[open.view as WorkViewId] : undefined;
  const unknown = !!open && !def && open.view !== "docs";
  useEffect(() => {
    if (unknown) openWorkView(null);
  }, [unknown]);
  const shown = !elsewhere && open && workspace?.sector && def ? { key: frameKey(workspace.id, def.id), view: def.id, workspaceId: workspace.id, environmentId: workspace.environmentId, sector: workspace.sector as SectorKey } : null;
  // Until a view opts in to being kept, the surface draws the shown frame alone: no list, no host subscriptions.
  if (!anyKept()) return shown ? <ViewFrame key={shown.key} view={shown.view} environmentId={shown.environmentId} workspaceId={shown.workspaceId} sector={shown.sector} /> : null;
  return <KeptFrames shown={shown} keepShown={!!def?.kept} />;
}

/** Whether any view keeps its frame (`WorkViewDef.kept`). */
const anyKept = (): boolean => Object.values(WORK_VIEWS).some((view) => view.kept);

/** The shown frame and the kept ones (lib/keptPlaces.ts), each kept frame inside React's Activity. */
function KeptFrames({ shown, keepShown }: { shown: Omit<FrameOf, "kept"> | null; keepShown: boolean }) {
  const frames = useKeptFrameList(shown, keepShown);
  return frames.map((frame) =>
    // A kept frame hidden is `display: none` with its DOM and state kept and every effect stopped (React's Activity);
    // shown again, its effects start again. The order is the keys', never the visits', so no frame's DOM moves.
    frame.kept ? (
      <Activity key={frame.key} mode={frame.key === shown?.key ? "visible" : "hidden"}>
        <ViewFrame view={frame.view} environmentId={frame.environmentId} workspaceId={frame.workspaceId} sector={frame.sector} />
      </Activity>
    ) : (
      <ViewFrame key={frame.key} view={frame.view} environmentId={frame.environmentId} workspaceId={frame.workspaceId} sector={frame.sector} />
    ),
  );
}

const frameKey = (workspaceId: string, view: string): string => `${workspaceId}:${view}`;

type FrameOf = { key: string; view: WorkViewId; workspaceId: string; environmentId: string; sector: SectorKey; kept: boolean };

/**
 * The frames the surface draws: the shown one, and those of views that opt in (`WorkViewDef.kept`) kept hidden by
 * lib/keptPlaces.ts's list and rules. A kept frame's workspace removed or linked again, its host's Work turned off,
 * its host's key or capabilities changed, or 15 minutes hidden: it goes, and a return builds it afresh.
 */
function useKeptFrameList(shown: Omit<FrameOf, "kept"> | null, keepShown: boolean): FrameOf[] {
  const workspaces = useWorkspaces();
  const catalogLoaded = useWorkspaceCatalog().loaded;
  const workHosts = useWorkHosts();
  const statuses = useEnvironmentStatuses();
  const [list, setList] = useState<readonly KeptPlace[]>(NONE);
  const [now, setNow] = useState(() => Date.now());
  const byId = useMemo(() => new Map(workspaces.map((w) => [w.id, { environmentId: w.environmentId, sector: w.sector }])), [workspaces]);
  const stamps = useMemo(() => new Map([...statuses].map(([id, status]) => [id, hostStamp(status)])), [statuses]);
  const live = dropStale(list, { now, workspaces: catalogLoaded ? byId : null, workHosts, stamps });
  const shownKey = shown?.key ?? null;
  // In a layout effect, so the list never lags a commit: the frame he left is hidden in the commit that shows the next.
  // Shown again with the same key it only takes its host's stamp now: a change while it shows is his to see, live.
  const placeKey = keepShown ? shownKey : null;
  const workspaceId = shown?.workspaceId ?? null;
  const environmentId = shown?.environmentId ?? null;
  const sector = shown?.sector ?? null;
  const stamp = environmentId ? (stamps.get(environmentId) ?? null) : null;
  useLayoutEffect(() => {
    setList((was) => showPlace(was, placeKey ? { key: placeKey, workspaceId, environmentId, sector, stamp } : null, Date.now()));
  }, [placeKey, workspaceId, environmentId, sector, stamp]);
  useLayoutEffect(() => {
    if (live !== list) setList(live);
  }, [live, list]);
  // One timer for the first hidden frame's 15 minutes.
  const expiry = nextExpiry(live);
  useEffect(() => {
    if (expiry === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, expiry - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [expiry]);
  const keeps = live.length > 0;
  useEffect(() => setKeptFrames(keeps), [keeps]);
  useEffect(() => () => setKeptFrames(false), []);
  const frames: FrameOf[] = [];
  for (const place of live) {
    if (place.key === shownKey && !keepShown) continue;
    const at = place.key.lastIndexOf(":");
    frames.push({ key: place.key, view: place.key.slice(at + 1) as WorkViewId, workspaceId: place.workspaceId!, environmentId: place.environmentId!, sector: place.sector as SectorKey, kept: true });
  }
  if (shown && !frames.some((f) => f.key === shown.key)) frames.push({ ...shown, kept: keepShown });
  return frames.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

const NONE: readonly KeptPlace[] = [];

export function ViewFrame({ view, environmentId, workspaceId, sector }: { view: WorkViewId; environmentId: string; workspaceId: string; sector: SectorKey }) {
  const def = WORK_VIEWS[view];
  const workspace = useWorkspaces().find((w) => w.id === workspaceId)!;
  const status = useLifeosStatus(environmentId);
  const session = useLifeosSession(environmentId, sector);
  // The view may paint the rows this window last read while the live ones come back: the region is busy until they land.
  const kept = useKeptRegion();
  // A kept frame shown again (`WorkViewDef.kept`): the region reads busy from its first revealed paint until its readers,
  // started again under it, have read; one that still paints kept rows keeps it busy after that, as on any visit.
  const appeared = useRef(false);
  useLayoutEffect(() => {
    if (!appeared.current) {
      appeared.current = true;
      return;
    }
    let done: (() => void) | null = kept.scope.add();
    const end = (): void => {
      done?.();
      done = null;
    };
    const frame = requestAnimationFrame(end);
    return () => {
      cancelAnimationFrame(frame);
      end();
    };
  }, [kept.scope]);
  // The host's silence (`unanswered`) is the newest fact, over the state it gave before.
  const state: LifeosStateName | null = session.unanswered ? "unreachable" : (status?.lifeos.state ?? null);
  // The header's controls come from the chunk. The module is kept in state: read from the chunk while rendering it is a
  // constant to the React Compiler, so a first render before the chunk landed kept its null and the controls never showed.
  const [loaded, setLoaded] = useState<WorkViewModule | null>(() => def.chunk.loaded());
  // The chunk's import failed: the body throws it where the view would stand, and the boundary says it with Retry.
  const [importFailed, setImportFailed] = useState<{ error: unknown } | null>(null);
  useEffect(() => {
    if (loaded) return;
    let live = true;
    void def.chunk.load().then(
      (module) => live && setLoaded(module),
      (error: unknown) => live && setImportFailed({ error }),
    );
    return () => {
      live = false;
    };
  }, [def, loaded]);
  const Head = loaded?.Head;
  const Kept = loaded?.Kept;
  const Title = loaded?.Title;
  const props = useMemo<WorkViewProps>(
    () => ({ env: environmentId, workspace, sector, lifeos: session, startThread: (about, at) => startThreadAbout(about, at?.projectId ?? null, at?.cwd) }),
    [environmentId, workspace, sector, session],
  );
  // A chunk already in hand draws its view in this frame's first commit. One not yet in hand draws the view's bones
  // itself, never through Suspense: React holds what follows a committed fallback back 300 ms, even when the import
  // answers in a microtask (perf row view-*, 2026-11-24: 317 ms, all of it the hold; Settings and Review paid it too).
  // The view mounts once, when the import lands.
  const View = loaded?.View ?? null;
  // The job's other views are warmed behind this one, one at a time in idle slots, in the column's order: his next
  // press then finds its code in hand and draws in its first commit, with no skeleton (perf row view-*: a first press
  // of a view cost a chunk's fetch and React's 300 ms hold after its skeleton).
  useEffect(() => preloadInTurn(viewChunksAfter(def.id)), [def.id]);
  const Icon = def.icon;
  // A view that reads the host alone (Routines) is never behind LifeOS's sign-in or its line.
  const gated = def.readsLifeos;
  // The session's own state counts too: its JWT can be refused or go unanswered while the host says connected.
  const signedOut = gated && (state === "signed-out" || state === "refused" || session.state === "signed-out" || session.state === "refused");
  // A host whose status ask went unanswered on an open link is down too (`unanswered`): its own name and Retry.
  const unreachable = gated && (state === "unreachable" || session.state === "unreachable");
  const linkDown = useHostLinkDown(environmentId);
  const computerOffline = useComputerOffline();
  // The frame owns Mail's offline note even when a host on this computer can still answer.
  const mailOffline = def.id === "mail" && computerOffline ? OFFLINE_WORDS : null;
  const actionLinkDown = session.client && LINK_LINE_VIEWS.has(def.id) ? (linkDown ?? mailOffline) : null;
  const silence = sessionWords(session);
  // The host answers, but this computer's key is never handed its LifeOS session (a given computer's): not silence, and Retry cannot help.
  const withheld = gated && !!session.withheld;
  // A sign-in he started and has not approved yet, and a host whose Work is off: each says so, with its own press.
  const pairing = gated && state === "pairing";
  const off = gated && state === "off";
  const refused = state === "refused" || session.state === "refused";
  // Each takes the rule's press (`useDownPress`): Sign in and Show the code where this window may sign the host in, Open
  // Settings where it may turn Work on; else who can.
  const offPress = useDownPress("off", environmentId);
  const signPress = useDownPress(pairing ? "pairing" : refused ? "refused" : "signed-out", environmentId);
  // A host never heard from (asleep, offline): its name and Retry, never bones that pulse for ever.
  // His Retry on it keeps the line, spinning, while the link tries (`retryLink`), never the view's bones under it.
  const [linkRetrying, setLinkRetrying] = useState(false);
  const away = gated && !session.client && (state === null || state === "unreachable") && (!!linkDown || linkRetrying);
  const [signingIn, setSigningIn] = useState(false);
  const host = registry.environment(environmentId)?.name ?? "This host";
  // A view with its own head (Mail) has no header over it, but the sign-in has no head and keeps the header, as does the
  // line of a session that did not answer: the view draws nothing under it then, its head included.
  const blocked = signedOut || pairing || off || away || withheld;
  // The host said its LifeOS is on its way: one named wait in the body's place, no press, and none of the view's
  // controls, which the host would refuse. A status not heard yet keeps the view's own bones.
  const hostWaits = useHostLive(environmentId).waits;
  const waits = gated && !blocked && !session.client && hostWaits;
  const held = blocked || waits;
  const headless = !!def.ownHead && !held && !unreachable;
  // The view covers the thread's pane, which goes inert under it (App.tsx): focus that was in the pane, or fell to the
  // page with it, lands on the view's heading, never on a composer or canvas control no one can see.
  const region = useRef<HTMLDivElement | null>(null);
  const heading = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const at = document.activeElement;
    const covered = region.current?.parentElement;
    if (!covered) return;
    if (!at || at === document.body || (covered.contains(at) && !region.current!.contains(at))) (heading.current ?? region.current)?.focus({ preventScroll: true });
  }, []);
  const [retrying, setRetrying] = useState(false);
  const retry = (): void => {
    setRetrying(true);
    // A Retry that fails is said once. The host's silence is said by the line, in the place of LifeOS's ("The box did
    // not answer", `reopenLifeos`), with no toast beside it; any other cause, which no line says, by one toast.
    reopenLifeos(environmentId, sector)
      .catch((err: unknown) => {
        if (isSilence(err)) return;
        void loadToast().then((toast) => toast.error(workErrorWords(err, { host: nameInLine(host) }) || sessionFailure("unanswered", false, host)));
      })
      .finally(() => setRetrying(false));
  };
  return (
    // Over every layer a thread's pane raises (its composer and queue reach z-30), under dialogs and menus (--layer-dialog 90):
    // the draft composer must not float over a view's body.
    <div
      ref={region}
      role="region"
      aria-label={def.label}
      aria-busy={kept.busy || undefined}
      // Headless, the region itself takes the focus the heading would have, and says the view's name.
      tabIndex={headless ? -1 : undefined}
      // A file dropped on a view opens in a new thread of the workspace (work/canvas/fileDrop.tsx).
      data-file-opens
      className="absolute inset-0 z-40 flex min-h-0 min-w-0 flex-col bg-background outline-none"
    >
      {headless ? null : (
        <div className="group/viewhead @container/viewhead flex h-10 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4 text-[13px]">
          {/* The glyph is the first to give way: under 26rem of header the name and the view's controls keep its room. On a
              page inside the view the way back stands alone, its arrow the one glyph before the name (docs/DESIGN.md). */}
          <Icon
            data-view-glyph
            className="size-3.5 shrink-0 text-muted-foreground @max-[26rem]/viewhead:hidden group-has-[[data-view-heading]_button]/viewhead:hidden"
          />
          {/* The name gives way to the view's own controls only once they have given all they can: it is cut, never drawn under them. */}
          {/* Its ring sits 4px off the words, which do not move for it. */}
          <span ref={heading} tabIndex={-1} data-view-heading className="focus-ring -mx-1 flex min-w-0 items-center rounded-sm px-1">
            {/* The view's name, or the way back from a page inside it (Back to Agenda, Back to People): never held, since
                going back needs no session. The view's controls are (below). */}
            {Title ? <Title {...props} /> : <span className="truncate font-medium text-foreground">{def.label}</span>}
          </span>
          <span className="flex-1" />
          {Head && !held ? <Head {...props} /> : null}
        </div>
      )}
      {actionLinkDown && !held ? <HostLinkLine word={actionLinkDown} retryHost={linkDown ? environmentId : undefined} /> : null}
      {unreachable && !blocked && !actionLinkDown ? (
        // The state line's shape (DESIGN.md "The state line"): 32px, glyph, the word in its tone, a muted detail, one action.
        <div data-view-state="failed" role="status" className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-[13px] leading-5">
          <StatusMark
            state="failed"
            word={silence}
            // A long computer name wraps beside Retry, never cut.
            wrap
            detail={!session.unanswered && status?.lifeos.state === "unreachable" ? `As of ${clockTime(status.lifeos.since)}` : undefined}
            className="min-w-0 flex-1"
          />
          <Button variant="ghost" size="xs" disabled={retrying} onClick={retry}>
            <BusyLabel busy={retrying} label="Retry" />
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {away ? (
          <EmptyState
            title={linkDown ?? linkDownWords(host, registry.statusOf(environmentId))}
            action={{
              label: "Retry",
              busy: linkRetrying,
              onClick: () => {
                setLinkRetrying(true);
                void retryLink(environmentId).finally(() => setLinkRetrying(false));
              },
            }}
          />
        ) : off ? (
          // Open Settings, where the switch is, for a key that may turn Work on there; else who can (`useDownPress`).
          <EmptyState
            title={sessionFailure("off", false, lifeosHostName(environmentId))}
            {...(offPress.press ? { action: { label: "Open Settings", onClick: openWorkSettings } } : offPress.elsewhere ? { line: offPress.elsewhere } : {})}
          />
        ) : withheld ? (
          <EmptyState title={silence} line={`Open ${def.label} from a computer that manages ${nameInLine(host)}.`} />
        ) : signedOut || pairing ? (
          <EmptyState
            title={sessionFailure(pairing ? "pairing" : refused ? "refused" : "signed-out", false, lifeosHostName(environmentId))}
            // The frame opens the sign-in dialog in place, the one Connections opens, for its sign-in and its code alike.
            {...(signPress.press ? { action: { label: DOWN_PRESS_LABEL[signPress.press], onClick: () => setSigningIn(true) } } : signPress.elsewhere ? { line: signPress.elsewhere } : {})}
          />
        ) : waits ? (
          <DownEmpty live={WAITS} environmentId={environmentId} onRetry={noRetry} />
        ) : (
          <KeptRegion value={kept.scope}>
            {/* Under the frame's own link line (Mail, Messages, Tasks, a meeting's page) the cause is said once, there: the body says only that the view did not load. */}
            <ViewBoundary
              label={def.label}
              cause={actionLinkDown ? null : linkDown}
              onRetry={() =>
                def.chunk.load().then((module) => {
                  setLoaded(module);
                  setImportFailed(null);
                })
              }
            >
              <Suspense fallback={def.bones?.(workspace) ?? <ViewSkeleton label={def.label} />}>
                {importFailed ? <Thrown error={importFailed.error} /> : View ? <View {...props} /> : (def.bones?.(workspace) ?? <ViewSkeleton label={def.label} />)}
              </Suspense>
            </ViewBoundary>
          </KeptRegion>
        )}
      </div>
      {/* A form he has open stays through a session that drops: it is the frame's, not the body's. */}
      {Kept && gated ? <Kept {...props} /> : null}
      {signingIn ? <SignInFor environmentId={environmentId} onClose={() => setSigningIn(false)} /> : null}
    </div>
  );
}

const WAITS = { down: null, waits: true } as const;
/** A failed import, thrown where its view would render, for the boundary to say. */
function Thrown({ error }: { error: unknown }): never {
  throw error;
}
/** The views the frame names a down link over (`HostLinkLine`, with Retry): their presses, and Mail's and Messages' reads, go through the host. */
export const LINK_LINE_VIEWS: ReadonlySet<WorkViewId> = new Set(["mail", "messages", "tasks", "prep"]);
const noRetry = (): void => {};

/** A view's chunk on its way: the one-column rows Tasks, Agenda, Docs and the lists start as, under the view's own header; a view that lands in another shape names its own (`WorkViewDef.bones`). */
function ViewSkeleton({ label }: { label: string }) {
  return (
    <div className="mx-auto w-full max-w-[720px] px-5 py-5">
      <SurfaceSkeleton kind="rows" count={6} label={`Loading ${label}`} />
    </div>
  );
}

/**
 * A view that throws (a LifeOS read refused, a chunk that did not load) is the view's error with Retry, which mounts it
 * again. The error stays, its Retry spinning, while what Retry asks (`onRetry`: the view's code fetched again) is out.
 * `cause`: the host's link words while it is down, the line in the error's place.
 */
export class ViewBoundary extends Component<{ label: string; children: ReactNode; cause?: string | null; onRetry?: () => void | Promise<unknown> }, { error: string | null; attempt: number; retrying: boolean }> {
  override state = { error: null as string | null, attempt: 0, retrying: false };
  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: workErrorWords(error) };
  }
  override render(): ReactNode {
    if (this.state.error !== null)
      return (
        <EmptyState
          title={`${this.props.label} did not load`}
          // While the host's link is down that is the cause, said in the link's words, over what the error said.
          line={this.props.cause || this.state.error || undefined}
          action={{
            label: "Retry",
            busy: this.state.retrying,
            onClick: () => {
              this.setState({ retrying: true });
              void Promise.resolve(this.props.onRetry?.())
                .catch(() => {})
                .finally(() => this.setState((s) => ({ error: null, attempt: s.attempt + 1, retrying: false })));
            },
          }}
        />
      );
    return <ViewAttempt key={this.state.attempt}>{this.props.children}</ViewAttempt>;
  }
}

function ViewAttempt({ children }: { children: ReactNode }) {
  return children;
}
