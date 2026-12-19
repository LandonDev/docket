import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { isStaleWatch } from "@shared/watch";
import { limitOnlyRoots } from "@shared/limitStrip";
import { stopAll } from "../lib/activity";
import { heldSuffix, useMacHeldTotal } from "../lib/macBridge";
import { useSlowClock } from "../lib/turnClock";
import { useStripSeated } from "../lib/limitShown";
import { minuteAge } from "../lib/duration";
import { mergeModelSettings, nativeModelId, resolveModel } from "../lib/models";
import type { HarnessId } from "../lib/session";
import * as serverCommands from "../lib/tcserver/commands";
import { sessionFromMeta, sessionStore, usePendingApprovals } from "../lib/tcserver/store";
import { useSessionMetasWhere } from "../lib/tcserver/metaSelect";
import type { SessionMeta } from "../lib/tcserver/types";
import { stateLine } from "@shared/notes";
import { useThreadNotes } from "../lib/threadNotes";
import { seatedSession, subscribeToastAnchor } from "../lib/toastAnchor";
import { subagentPort } from "../lib/subagentPort";
import { needLinePort } from "../lib/threads/needLinePort";
import { BusyLabel, Button } from "../components/ui/button";
import { StatusMark, type ThreadState } from "../components/ui/status";
import { cn } from "../lib/cn";
import { ChevronDown } from "./icons";
import { LazyPopover } from "./menuRows";
import { ModelPicker } from "./ModelPicker";

type Props = {
  /** Scopes the needs-you banner to one project; null shows every root.
   *  Paused and errored trees always span every workspace — Continue acts
   *  on a thread by id, so it needs no project of its own to run in. */
  projectId: string | null;
  /** The thread on screen: its own question rides the transcript, not a banner. */
  activeSessionId?: string;
  onOpen: (sessionId: string) => void;
};

type Kind = "recovery" | "paused" | "needs-you" | "watching";

const GLOBAL_ROOT = (m: SessionMeta): boolean => !m.parentId && !m.archived;

/** Every meta a banner can name: a root that is paused, can continue, waits on
 *  the person or watches; and every failed thread under one, which says whether
 *  its root's failures are all the limits strip's. A push of any other thread
 *  renders no banner. */
const BANNER_HELD = (m: SessionMeta): boolean =>
  (GLOBAL_ROOT(m) && (!!m.treeHasPaused || !!m.treeCanContinue || m.status === "waiting" || m.status === "watching")) ||
  (!m.archived && !!m.canContinue);

const ROOT = (m: SessionMeta, projectId: string | null): boolean =>
  GLOBAL_ROOT(m) && (projectId === null || m.projectId === projectId);

export type BannerThreads = {
  paused: SessionMeta[];
  /** batch threads paused with their master, folded out of `paused` */
  batchPaused: number;
  recovery: SessionMeta[];
  needsYou: SessionMeta[];
};

/**
 * Paused and recovery span every workspace — a resume or a continue acts on
 * a thread by id, so switching to its project first buys nothing. Needs-you
 * stays scoped to `projectId` (null for every root). The thread already on
 * screen is left out where it says the state itself: its strip offers Stop
 * and Continue, its question and its own failure ride the transcript. A
 * thread waiting on an approval (`approvals`, the store's pending index) is
 * left out of Needs you too: its toast already asks, with Allow and Deny.
 * A root whose every failed thread is stopped on a usage limit (`limited`,
 * src/shared/limitStrip.ts `limitOnlyRoots`) is left out of recovery: the
 * limits strip under the rail's usage rows says it, with its own presses.
 */
export function bannerThreads(
  metas: readonly SessionMeta[],
  projectId: string | null,
  activeSessionId: string | undefined,
  approvals: ReadonlyMap<string, unknown> = new Map(),
  limited: ReadonlySet<string> = new Set(),
): BannerThreads {
  const allPaused: SessionMeta[] = [];
  const recovery: SessionMeta[] = [];
  const needsYou: SessionMeta[] = [];
  for (const m of metas) {
    if (GLOBAL_ROOT(m)) {
      if (m.treeHasPaused) allPaused.push(m);
      // Its own failure's card carries Continue; a failed descendant's does not.
      // A tree he paused is his Resume's: Continue takes none of it.
      if (m.treeCanContinue && !m.treeHasPaused && !limited.has(m.id) && !(m.id === activeSessionId && m.status === "error")) recovery.push(m);
    }
    if (ROOT(m, projectId) && m.status === "waiting" && m.id !== activeSessionId && !approvals.has(m.id)) {
      needsYou.push(m);
    }
  }
  // A batch thread paused with its master folds under the master's line.
  const pausedIds = new Set(allPaused.map((m) => m.id));
  const folded = (m: SessionMeta): boolean => !!m.masterId && pausedIds.has(m.masterId);
  const paused = allPaused.filter((m) => !folded(m) && m.id !== activeSessionId);
  const shownIds = new Set(paused.map((m) => m.id));
  const batchPaused = allPaused.filter((m) => folded(m) && shownIds.has(m.masterId!)).length;
  return { paused, recovery, needsYou, batchPaused };
}

/**
 * Roots in `projectId` (null: every root) whose wait may be stuck: what they
 * run has gone quiet past what is normal for it, or never started
 * (isStaleWatch), the longest quiet first; the thread on screen is left out,
 * its own line says it.
 */
export function staleWatchers(
  metas: readonly SessionMeta[],
  projectId: string | null,
  activeSessionId: string | undefined,
  now: number,
): SessionMeta[] {
  return metas
    .filter((m) => ROOT(m, projectId) && m.id !== activeSessionId && isStaleWatch(m, now))
    .sort((a, b) => quietFrom(a) - quietFrom(b));
}

/** A banner's subject and what it says about it. */
export type BannerLine = { subject: string | Named; detail: string | null };

/** Since when a thread has been quiet (an older host: since it began to watch). */
const quietFrom = (m: Pick<SessionMeta, "background" | "busyWith">): number => m.busyWith?.quietSince ?? m.busyWith?.since ?? m.background?.watchingSince ?? 0;

/** The quiet banner's line: the thread and for how long it has been quiet in whole minutes ("for 11m", amber; the banner
 *  reads the half-minute clock), or the count. An older host's thread says how long it has watched. */
export function staleText(stale: readonly Pick<SessionMeta, "title" | "background" | "busyWith">[], now: number): BannerLine {
  if (stale.length !== 1) return { subject: `${stale.length} threads`, detail: stale.some((m) => !m.busyWith) ? "for over 30 min" : "for a while" };
  const { title, busyWith: busy, background } = stale[0];
  if (busy?.notStarted) return { subject: title, detail: "its command has not started" };
  // Under the word Quiet the fact is only for how long: "Quiet  Ship the phone build  for 11m".
  const quiet = busy?.quietSince === undefined ? null : `for ${minuteAge(now - busy.quietSince)}`;
  return { subject: title, detail: quiet ?? minuteAge(now - (background?.watchingSince ?? now)) };
}

/** The paused banner's line: the thread (or the count), the batch threads paused with their master, and the Mac jobs waiting with it when any. */
export function pausedText(paused: readonly Pick<SessionMeta, "title">[], held: number, batchPaused = 0): BannerLine {
  const subject = paused.length === 1 ? paused[0].title : `${paused.length} threads`;
  const batch = batchPaused > 0 ? `, and ${batchPaused} batch thread${batchPaused === 1 ? "" : "s"} with it` : "";
  return { subject, detail: `${batch}${heldSuffix(held)}`.replace(/^, /, "") || null };
}

/** Other threads by name, so a bar never reads as the open thread's: the first two titles and how many more. */
export type Named = { titles: readonly string[]; more: number };

export function namedThreads(titles: readonly string[]): Named {
  return { titles: titles.slice(0, 2), more: Math.max(0, titles.length - 2) };
}

/** The words a bar draws, wide ("A, B and 3 more") or narrow, where the second title goes into the count ("A and 4 more"). */
export function namedWords({ titles: [first, second], more }: Named, narrow = false): string[] {
  if (second === undefined) return [first];
  if (narrow) return [first, ` and ${more + 1} more`];
  return more > 0 ? [first, ", ", second, ` and ${more} more`] : [first, " and ", second];
}

/**
 * One row under the title bar per thread state the user must act on:
 * paused trees (Continue / Stop) and trees whose last turn failed (Continue)
 * across every workspace, threads waiting on an answer in the open project
 * that are not the one on screen (Open), and roots watching too long (Open,
 * Stop all). Each row leads with the state's mark and word, then the subject
 * and a muted detail; no wash, the mark carries the tone.
 */
export function ThreadBanners({ projectId, activeSessionId: activeTab, onOpen }: Props) {
  // The thread on screen as the approval toasts read it, the one whose footer holds the toast stack: the shown subagent's
  // while one is up, so the hidden thread's own question has its row here. The active tab's where no footer seats one.
  const seated = useSyncExternalStore(subscribeToastAnchor, seatedSession, () => null);
  // A Work thread under a shown subagent is hidden whatever its footer's state (folded, both footers inert): its own
  // question is the toast's (HiddenQuestionToast), so its row is left out as an approval's is.
  const shownChild = useSyncExternalStore(subagentPort.subscribe, () => (activeTab ? (subagentPort.shownOf(activeTab)?.id ?? null) : null));
  const activeSessionId = shownChild ?? seated ?? activeTab;
  const metas = useSessionMetasWhere(BANNER_HELD);
  const pending = usePendingApprovals();
  const approvals = useMemo(() => (shownChild && activeTab ? new Map<string, unknown>([...pending, [activeTab, true]]) : pending), [pending, shownChild, activeTab]);
  // One pass per meta change, never per render: the lists feed the buttons below.
  // A thread is left to the limits strip only while one is on screen: with the foot unmounted, the banner says it.
  const strip = useStripSeated();
  const { paused, recovery, needsYou, batchPaused } = useMemo(
    () => bannerThreads(metas, projectId, activeSessionId, approvals, strip ? limitOnlyRoots(metas, (id) => sessionStore.ancestorsOf(id).at(-1) ?? id) : undefined),
    [activeSessionId, metas, projectId, approvals, strip],
  );
  const [busy, setBusy] = useState<Kind | "stop" | null>(null);
  const [failed, setFailed] = useState<Record<Kind, number>>({ recovery: 0, paused: 0, "needs-you": 0, watching: 0 });
  // Mac calls the paused trees hold on their hosts (lib/macBridge.ts): they wait with the thread and resume with it.
  const pausedIds = useMemo(() => paused.map((m) => m.id), [paused]);
  const held = useMacHeldTotal(pausedIds);
  // The half-minute clock runs only while some root watches at all.
  const anyWatching = useMemo(() => metas.some((m) => GLOBAL_ROOT(m) && m.status === "watching"), [metas]);
  const now = useSlowClock(anyWatching);
  const stale = useMemo(
    () => (now ? staleWatchers(metas, projectId, activeSessionId, now) : []),
    [activeSessionId, metas, now, projectId],
  );

  // One Docket says the open thread's own need first, above the bars that name the others (oneDocket/features/needTop.tsx).
  const Top = needLinePort.adds?.Top;
  const top = Top && activeSessionId ? <Top sessionId={activeSessionId} onOpen={onOpen} /> : null;
  if (!top && paused.length === 0 && recovery.length === 0 && needsYou.length === 0 && stale.length === 0) return null;

  const run = async (kind: Kind | "stop", work: () => Promise<number>): Promise<void> => {
    if (busy) return;
    setBusy(kind);
    const tally = kind === "stop" ? "paused" : kind;
    setFailed((prev) => ({ ...prev, [tally]: 0 }));
    try {
      const n = await work();
      setFailed((prev) => ({ ...prev, [tally]: n }));
    } catch {
      const total = kind === "recovery" ? recovery.length : kind === "watching" ? stale.length : paused.length;
      setFailed((prev) => ({ ...prev, [tally]: total }));
    } finally {
      setBusy(null);
    }
  };

  // Per thread, never the server-wide batch: the banner only lists this
  // project's roots, so only those may move.
  const each = async (list: SessionMeta[], work: (id: string) => Promise<unknown>) =>
    (await Promise.allSettled(list.map((m) => work(m.id)))).filter((r) => r.status === "rejected").length;
  const continuePaused = () => run("paused", () => each(paused, serverCommands.resume));
  const stopPaused = () => run("stop", () => each(paused, serverCommands.interrupt));
  const continueErrored = (settings?: serverCommands.QueueRunSettings) =>
    run("recovery", () => each(recovery, (id) => serverCommands.continueSession(id, settings)));
  const continueLabel = recovery.length === 1 ? "Continue" : "Continue all";
  const stopWatchers = () => run("watching", () => each(stale, stopAll));

  // Under One Docket's top the bars name their threads; the old app counts them.
  const several = (list: readonly SessionMeta[]): string | Named =>
    list.length === 1 ? list[0].title : Top ? namedThreads(list.map((m) => m.title)) : `${list.length} threads`;
  return (
    <section className="shrink-0" aria-label="Thread alerts" aria-live="polite">
      {top}
      {needsYou.length === 1 ? (
        <NeedsYouBanner thread={needsYou[0]} onOpen={onOpen} />
      ) : needsYou.length > 1 ? (
        <Banner
          kind="needs-you"
          line={{ subject: several(needsYou), detail: null }}
          primary={{ label: "Open first", onClick: () => onOpen(needsYou[0].id) }}
        />
      ) : null}
      {recovery.length > 0 ? (
        <Banner
          kind="recovery"
          line={{ subject: several(recovery), detail: null }}
          failed={failed.recovery}
          disabled={busy !== null}
          primary={{
            label: continueLabel,
            busyLabel: "Continuing…",
            busy: busy === "recovery",
            onClick: () => void continueErrored(),
          }}
          menu={
            <ContinueAs
              from={recovery[0]}
              label={continueLabel}
              disabled={busy !== null}
              onContinue={(settings) => void continueErrored(settings)}
            />
          }
        />
      ) : null}
      {stale.length > 0 ? (
        <Banner
          kind="watching"
          line={staleText(stale, now)}
          // An older host knows only how long a thread has watched: its banner keeps the state's name.
          word={stale.every((m) => m.busyWith) ? "Quiet" : undefined}
          amber={stale.length === 1}
          failed={failed.watching}
          disabled={busy !== null}
          secondary={{ label: "Stop all", busyLabel: "Stopping…", busy: busy === "watching", onClick: () => void stopWatchers() }}
          primary={{ label: "Open", onClick: () => onOpen(stale[0].id) }}
        />
      ) : null}
      {paused.length > 0 ? (
        <Banner
          kind="paused"
          line={pausedText(paused, held, batchPaused)}
          failed={failed.paused}
          disabled={busy !== null}
          secondary={{
            label: paused.length === 1 ? "Stop" : "Stop all",
            busyLabel: "Stopping…",
            busy: busy === "stop",
            onClick: () => void stopPaused(),
          }}
          primary={{
            label: paused.length === 1 ? "Continue" : "Continue all",
            busyLabel: "Continuing…",
            busy: busy === "paused",
            onClick: () => void continuePaused(),
          }}
        />
      ) : null}
    </section>
  );
}

/** A banner's button; while `busy` it says `busyLabel` beside a spinner, holding its width. */
type Action = { label: string; onClick: () => void; busy?: boolean; busyLabel?: string };

/** One thread waiting on the person: its title, and the first line of its
 *  notes' State — what it was doing when it stopped to ask. */
function NeedsYouBanner({ thread, onOpen }: { thread: SessionMeta; onOpen: (sessionId: string) => void }) {
  const notes = useThreadNotes(thread.environmentId, thread.id);
  const state = notes ? stateLine(notes.text) : null;
  return (
    <Banner
      kind="needs-you"
      line={{ subject: thread.title, detail: state }}
      primary={{ label: "Open", onClick: () => onOpen(thread.id) }}
    />
  );
}

/** The split half of the error banner's Continue: restart every errored
 *  thread on another model or effort. Opens on the first thread's own. */
function ContinueAs({
  from,
  label,
  disabled,
  onContinue,
}: {
  from: SessionMeta;
  label: string;
  disabled: boolean;
  onContinue: (settings: serverCommands.QueueRunSettings) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<{ harness: HarnessId; model: string }>({ harness: "claude", model: "" });
  const [settings, setSettings] = useState<Record<string, string>>({});

  const onOpenChange = (next: boolean) => {
    if (next) {
      const session = sessionFromMeta(from);
      setChoice({ harness: session.harness, model: session.model });
      setSettings(session.modelSettings);
    }
    setOpen(next);
  };
  const submit = () => {
    setOpen(false);
    onContinue({
      provider: choice.harness,
      model: nativeModelId(choice.model),
      reasoning: serverCommands.reasoningOf({ modelSettings: settings }),
    });
  };

  return (
    <LazyPopover
      trigger={
        <Button
          variant="secondary"
          size="icon-xs"
          disabled={disabled}
          aria-label="Continue on another model"
          className="rounded-l-none border-l border-border"
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      }
      open={open}
      onOpenChange={onOpenChange}
      side="bottom"
      align="end"
      label="Continue as"
      className="w-75 gap-0 px-3 pt-3 pb-3"
    >
      <p className="text-[13px] font-medium">Continue as</p>
      <div className="mt-2 -ml-1 flex flex-wrap items-center gap-1">
        <ModelPicker
          harness={choice.harness}
          model={choice.model}
          environmentId={from.environmentId}
          onChange={(harness, model) => {
            setChoice({ harness, model });
            setSettings(mergeModelSettings(resolveModel(harness, model, from.environmentId), settings));
          }}
          settings={{ values: settings, onChange: setSettings }}
        />
      </div>
      <Button className="mt-3 w-full" onClick={submit}>
        {label}
      </Button>
    </LazyPopover>
  );
}

const BANNER_STATE: Record<Kind, ThreadState> = {
  "needs-you": "waiting",
  recovery: "failed",
  paused: "paused",
  watching: "watching",
};

/** One 32px row under the title bar: the state's mark and word, the subject, a muted detail, the actions at the end. */
function Banner({
  kind,
  line,
  word,
  amber = false,
  failed = 0,
  disabled = false,
  primary,
  secondary,
  menu,
}: {
  kind: Kind;
  line: BannerLine;
  /** The word in the state's place: a watch gone quiet says "Quiet" (the thread's own line says what it runs). */
  word?: string;
  /** The detail is the person's problem (a watch gone stale). */
  amber?: boolean;
  failed?: number;
  disabled?: boolean;
  primary: Action;
  secondary?: Action;
  /** Split-button half beside the primary (a chevron and its popover). */
  menu?: ReactNode;
}) {
  return (
    <div
      role={kind === "paused" || kind === "watching" ? "status" : "alert"}
      className="@container flex h-8 items-center gap-1 border-b border-border px-3 text-xs"
    >
      <StatusMark state={BANNER_STATE[kind]} word={word ?? true} className="shrink-0" />
      {typeof line.subject === "string" ? <span className={TITLE}>{line.subject}</span> : <NamedThreads named={line.subject} />}
      {line.detail ? (
        <span className={cn("min-w-0 truncate", amber ? "text-warning tabular-nums" : "text-muted-foreground")}>{line.detail}</span>
      ) : null}
      {failed > 0 ? <span className="shrink-0 text-muted-foreground">{failed} failed</span> : null}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {secondary ? (
          <Button variant="ghost" size="xs" onClick={secondary.onClick} disabled={disabled}>
            <BusyLabel busy={!!secondary.busy} label={secondary.label} busyLabel={secondary.busyLabel} />
          </Button>
        ) : null}
        <span className="flex items-center">
          <Button
            variant="secondary"
            size="xs"
            onClick={primary.onClick}
            disabled={disabled}
            className={menu ? "rounded-r-none" : undefined}
          >
            <BusyLabel busy={!!primary.busy} label={primary.label} busyLabel={primary.busyLabel} />
          </Button>
          {menu}
        </span>
      </span>
    </div>
  );
}

const TITLE = "min-w-0 truncate font-medium text-foreground";
const JOIN = "shrink-0 whitespace-pre text-muted-foreground";

/** Other threads' titles in full ink, each cut on its own; the joins and the count muted and never cut (all are items
 *  of one row, so only the titles give way). A narrow bar (the row's own width) folds the second title into the count,
 *  so "and 1 more" stays in sight. */
function NamedThreads({ named }: { named: Named }) {
  const [first, ...wide] = namedWords(named);
  const [, narrow] = namedWords(named, true);
  return (
    <span data-named="" className="flex min-w-0 items-baseline">
      <span className={TITLE}>{first}</span>
      {wide.map((part, i) => (
        <span key={i} className={cn(i % 2 === 0 ? JOIN : TITLE, "@max-[32rem]:hidden")}>
          {part}
        </span>
      ))}
      {narrow ? (
        <span data-narrow="" className={cn(JOIN, "hidden @max-[32rem]:inline")}>
          {narrow}
        </span>
      ) : null}
    </span>
  );
}

// The thread's own question under a shown subagent: its toast rides this chunk, off the first paint (App mounts it).
export { HiddenQuestionToast } from "./QuestionToast";
