import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { linkDownWords, useHostLinkDown } from "../shell/hostLinkDown";
import { BusyLabel, Button } from "../../components/ui/button";
import { ItemButton } from "../../components/ui/item";
import { Bones, Region } from "../../components/bones";
import { StatusMark } from "../../components/ui/status";
import { useRovingList } from "../../hooks/useRovingList";
import type { SectorKey } from "@shared/work";
import { useEnvironmentStatus, useEnvironments } from "../../lib/connection";
import { cn } from "../../lib/cn";
import { nameInLine } from "../../lib/hostWords";
import { workErrorWords } from "../../lib/workErrorWords";
import { registerToastAnchor } from "../../lib/toastAnchor";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import type { WorkPlaceProps } from "../places/registry";
import { sectorName } from "../shell/actions";
import { useMinute } from "../tasks/minute";
import { CutDetail } from "../canvas/QuietLine";
import { useTodayEnv } from "./env";
import { downIsSilence, downWords, useDownPress, type LifeosDown } from "../shell/lifeosDown";
import { useDownAction } from "../shell/DownSignIn";
import { connectingWords, lifeosStateOf } from "../shell/lifeosWords";
import { Spinner } from "../../components/ui/spinner";
import { HeldSheet } from "./HeldSheet";
import { firstScreen, foldKey, foldOf, page, type ShownSection, type TodayPage } from "./model";
import { openAddWorkspace } from "./open";
import { fedOf, focusOfToday, keepFocus, keepScroll, scrollOfToday, unfold, useTodayState } from "./store";
import { ROW_GRID, ROW_SLOT, TITLE_EDGE, TODAY_COLUMN, TODAY_INSET, TodayRowSlot, TodayRowView, type RowPhase } from "./TodayRow";
import type { TodayFailure, TodayRow, TodaySection } from "./types";
import { noteOpened, pageOpen, SourceRuns } from "./warm";
import { layoutWords } from "../../lib/layoutWords";

/**
 * Today (docs/DESIGN.md "Today", docs/agents/work-today.md): one column
 * under the place's header that lists, for every job on every host, what
 * waits on his press, today's meetings, what is due, mail no one answered
 * and files others changed. Each section is a source (sources.ts); the page
 * merges what they answer (model.ts) and draws it. Nothing waits for the
 * whole page: a section that has never answered draws its own bones.
 */

const dateLine = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

/** The header's end: the date, which turns at midnight. */
export function Head(_props: WorkPlaceProps) {
  const now = useMinute();
  return <time className="text-xs tabular-nums text-muted-foreground">{dateLine.format(now)}</time>;
}

/** A host the foot names, in its link's own words as they change ("Reconnecting to the box…", then "The box is offline"). */
function OfflineLine({ id, name }: { id: string; name: string }) {
  const status = useEnvironmentStatus(id);
  return <p data-today-offline={id}>{linkDownWords(name, status)}</p>;
}

export function View(_props: WorkPlaceProps) {
  const { env, reach, lifeosHost, retryLifeos, open } = useTodayEnv();
  const state = useTodayState();
  const environments = useEnvironments();
  const model = useMemo(() => page(fedOf(state), { jobs: env.workspaces, lifeos: reach, folds: state.folds, gone: state.gone, open }), [state, env.workspaces, reach, open]);
  const hostName = (id: string): string => environments.find((e) => e.id === id)?.name ?? "A host";
  // A job has one name everywhere: its workspace's, as the rail and the held sheet say it.
  const jobName = (sector: SectorKey): string => env.workspaceOf(sector)?.name ?? sectorName(sector);
  // He comes back to where he was: the scroll is kept with the folds. The scroller keeps its strip, so the column
  // does not move when the list first overflows or a sheet takes the pointer.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scrollOfToday();
  }, []);
  // The column under 480px (TodayRow.tsx `ROW_GRID`): a toast there is as wide as a row, so it gets a strip of its
  // own under the list while one of the page's toasts is up, and covers no row's verbs.
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setCompact(el.clientWidth < COMPACT_PX));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const sheetOpen = state.held !== null;
  // How many toasts' places the narrow strip keeps: the page's own that are up, as many as the toaster shows.
  const strip = compact && !sheetOpen ? Math.min(state.toastsUp, STRIP_MOST) : 0;
  // While it is open the page runs its sources itself; closed, they run on for ten minutes (warm.tsx).
  useLayoutEffect(() => {
    pageOpen(true);
    noteOpened();
    return () => pageOpen(false);
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} data-today onScroll={(event) => keepScroll(event.currentTarget.scrollTop)} className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
        <SourceRuns env={env} />
        <TodayPageView
          model={model}
          hostName={hostName}
          jobName={jobName}
          lifeosHost={lifeosHost ? hostName(lifeosHost) : null}
          lifeosEnv={lifeosHost}
          onRetryLifeos={retryLifeos}
          leaving={state.leaving}
          closing={state.closing}
          toastsElsewhere={sheetOpen || compact}
          landsOnOpen
        />
        <HeldSheet />
      </div>
      {/* The narrow column's toasts: a strip under the list while one of the page's own is up, the rows' width, as tall
          as the page's toasts stand when the stack opens under the pointer (one toast's place each, as many as the
          toaster shows), so even an open stack covers no row. Not while the held sheet is open (TodayPageView's own
          anchor says why). */}
      <div
        aria-hidden
        data-today-strip={strip > 0 ? "up" : undefined}
        style={{ height: `${strip * STRIP_REM}rem` }}
        className="flex shrink-0 items-end px-6"
      >
        <span ref={compact && !sheetOpen ? registerToastAnchor : undefined} className="h-0 flex-1" />
      </div>
    </div>
  );
}

/** One toast's place in the narrow strip, its gap with it (5rem, as the strip stood for one), and how many the toaster shows (toaster.tsx `visibleToasts`). */
const STRIP_REM = 5;
const STRIP_MOST = 4;

/** The column's width under which the grid is compact (TodayRow.tsx: 30rem). */
const COMPACT_PX = 480;

const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * The page drawn from its model: the preview and the tests hand it one.
 * Every row on it, and every fold line between them, is one list to the
 * keyboard, in page order: one tab stop, ↑ ↓ Home End move, Enter opens the
 * row or the fold, Space ticks a task. When the page opens, focus lands
 * where it was when he left, else on the first row.
 */
export function TodayPageView({
  model,
  hostName,
  jobName = sectorName,
  lifeosHost = null,
  lifeosEnv = null,
  onRetryLifeos,
  leaving = NO_KEYS,
  closing = NO_KEYS,
  toastsElsewhere = false,
  landsOnOpen = false,
}: {
  model: TodayPage;
  hostName: (environmentId: string) => string;
  /** A row's job, as the rail names it. */
  jobName?: (sector: SectorKey) => string;
  /** The computer Today reads LifeOS through, by name ("The box"): the LifeOS line names it. */
  lifeosHost?: string | null;
  /** That computer's id: whether this window may turn Work on there (Work off's Open Settings). */
  lifeosEnv?: string | null;
  onRetryLifeos?: (() => void | Promise<void>) | undefined;
  /** Rows on their way out by his own act: fading, then their place closing. */
  leaving?: ReadonlySet<string>;
  closing?: ReadonlySet<string>;
  /** The toasts do not sit over the titles now: the held sheet is over the page (they go back to the window's corner, behind it, as under any sheet), or the column is narrow and they have a strip under the list. */
  toastsElsewhere?: boolean;
  /** The live page: focus lands when the page first has a row, and where it stands is kept for his return. */
  landsOnOpen?: boolean;
}) {
  // The live page's first commit draws the blocks that fill its first screen (`firstScreen`), and the rest in a
  // transition right after, which a press can cut into: the open draws what is on screen first. A page he left scrolled
  // down comes back whole, so its scroll lands where it was.
  const [whole, setWhole] = useState(() => !landsOnOpen || scrollOfToday() > 0);
  useEffect(() => {
    if (!whole) startTransition(() => setWhole(true));
  }, [whole]);
  const shown = model.kind === "day" ? model.keys : NONE;
  // A row on its way out is no longer one the arrows stop on.
  const keys = useMemo(() => (leaving.size || closing.size ? shown.filter((key) => !leaving.has(key) && !closing.has(key)) : shown), [shown, leaving, closing]);
  const [focused, setFocused] = useState<string | null>(() => (landsOnOpen ? focusOfToday() : null));
  const roving = useRovingList<HTMLDivElement>({ keys, selected: focused, onSelect: setFocused });
  const stop = focused !== null && keys.includes(focused) ? focused : (keys[0] ?? null);
  const focusRow = (key: string): void => roving.listRef.current?.querySelector<HTMLElement>(`[data-roving-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  // The page opened: focus lands where it stood when he left, else on the first row; once, unless he is already somewhere in it.
  const landed = useRef(!landsOnOpen);
  useEffect(() => {
    if (landed.current || stop === null || !whole) return;
    landed.current = true;
    const at = document.activeElement;
    if (at && at !== document.body && roving.listRef.current?.contains(at)) return;
    // The scroll is back where it was. A stop he scrolled away from before he left is out of sight: the first stop in
    // sight takes the focus then, so the first arrow goes on from what he sees.
    const seen = inSight(roving.listRef.current, keys);
    const to = seen.length === 0 || seen.includes(stop) ? stop : seen[0]!;
    if (to !== stop) setFocused(to);
    focusRow(to);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first row is there and the page is whole
  }, [stop === null, whole]);
  useEffect(() => {
    if (landsOnOpen && focused !== null) keepFocus(focused);
  }, [landsOnOpen, focused]);
  // The stop the arrows were on is gone. A fold he opened hands its focus to the first row it showed; a row that left
  // by his own act hands it to the row that takes its place.
  const order = useRef(shown);
  useEffect(() => {
    const before = order.current;
    order.current = shown;
    if (focused === null || keys.includes(focused)) return;
    const was = new Set(before);
    const at = before.indexOf(focused);
    const next =
      (foldOf(focused) ? keys.find((key) => !was.has(key)) : undefined) ??
      [...before.slice(at + 1), ...before.slice(0, Math.max(0, at)).reverse()].find((key) => keys.includes(key)) ??
      keys[0] ??
      null;
    setFocused(next);
    const on = document.activeElement;
    if (on && on !== document.body && !on.hasAttribute("data-work-place")) return;
    if (next) {
      // The stop that takes the focus may be far from the one that left: it is brought into sight with it.
      focusRow(next);
      roving.listRef.current?.querySelector<HTMLElement>(`[data-roving-key="${CSS.escape(next)}"]`)?.scrollIntoView?.({ block: "nearest" });
    } else {
      // No stop is left (the page turns "All clear"): the page itself takes the focus, so the next key is still Today's.
      document.querySelector<HTMLElement>('[data-work-place="today"]')?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the stops change under the focus
  }, [keys]);
  if (model.kind === "no-jobs") return <EmptyState title="No jobs yet" line={layoutWords().todayEmpty} action={{ label: "Add workspace", onClick: openAddWorkspace }} />;
  if (model.kind === "clear") return <EmptyState title="All clear" line={model.line ?? "Nothing needs you today."} />;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).hasAttribute("data-roving-key")) roving.onRowKeyDown(event);
  };
  const onFocus = (event: FocusEvent<HTMLDivElement>): void => {
    const at = event.target as HTMLElement;
    const key = at.closest("[data-today-row]")?.getAttribute("data-today-row") ?? at.getAttribute("data-roving-key");
    if (key && key !== focused) setFocused(key);
  };
  const offline = new Set(model.offline);
  const phaseOf = (key: string): RowPhase => (closing.has(key) ? "closing" : leaving.has(key) ? "leaving" : undefined);
  return (
    <div className={cn("flex flex-1 flex-col", TODAY_COLUMN)}>
      {/* The foot's runway is a toast and its gaps tall: the last row can always be scrolled clear of the stack. */}
      <div ref={roving.listRef} onKeyDown={onKeyDown} onFocus={onFocus} className={cn("flex flex-col pt-6 pb-24", TODAY_INSET)}>
      {(whole ? model.blocks : model.blocks.slice(0, firstScreen(model.blocks))).map((block) =>
        block.kind === "section" ? (
          <Section key={block.section.id} section={block.section} hostName={hostName} jobName={jobName} phaseOf={phaseOf} stop={stop} offline={offline} />
        ) : block.kind === "lost" ? (
          // A job's session on another host that is down: said once for the page, with what every section left out.
          <div key={`lost:${block.failure.environmentId}:${block.failure.down ?? "connecting"}`} data-today-lost={block.failure.down ?? "connecting"} className="mt-6 first:mt-0">
            <HostLine failure={block.failure} name={hostName(block.failure.environmentId)} />
          </div>
        ) : (
          <div key="lifeos" data-today-lifeos={block.reach} className="mt-6 first:mt-0">
            {block.reach === "connecting" ? (
              // The host said LifeOS is on its way: its name and the wait, with no press.
              <PageLine waits word={connectingWords(lifeosHost)} />
            ) : (
              <LifeosLine down={block.reach} environmentId={lifeosEnv ?? ""} host={lifeosHost} retry={onRetryLifeos} />
            )}
          </div>
        ),
      )}
      {model.offline.length > 0 ? (
        <div className={cn("mt-6 flex flex-col gap-1 pe-3 text-xs leading-4 text-muted-foreground", TITLE_EDGE)}>
          {model.offline.map((id) => (
            <OfflineLine key={id} id={id} name={hostName(id)} />
          ))}
        </div>
      ) : null}
      </div>
      {/* Where a toast sits (lib/toastAnchor.ts): at the page's foot over the titles, clear of the ticks before them and
          the verbs after. Not in a narrow column, where there is no such room (the page gives the toasts a strip under
          the list), nor while the held sheet is open: a sheet lies over the toasts, and one seated here would show cut
          by its edge. */}
      <div aria-hidden className="pointer-events-none sticky bottom-0 mt-auto">
        <div className={TODAY_INSET}>
          <div className={cn("px-3", ROW_GRID)}>
            <span />
            <span ref={toastsElsewhere ? undefined : registerToastAnchor} data-today-toasts className="h-0" />
          </div>
        </div>
      </div>
    </div>
  );
}

const NONE: string[] = [];

/** A read's error that only says the wait ran out, in this page's words or the link's ("work.outbox.list timed out"). */
const TIMEOUT_WORDS = /timed out|did not answer in time/i;

/** The stops whose row is in sight in the page's scroller, in order; none where nothing is laid out (a test's document). */
function inSight(list: HTMLElement | null, keys: readonly string[]): string[] {
  const view = list?.closest("[data-today]")?.getBoundingClientRect();
  if (!list || !view || view.height === 0) return [];
  return keys.filter((key) => {
    const box = list.querySelector(`[data-roving-key="${CSS.escape(key)}"]`)?.getBoundingClientRect();
    return !!box && box.top >= view.top && box.bottom <= view.bottom;
  });
}

function Section({
  section,
  hostName,
  jobName,
  phaseOf,
  stop,
  offline,
}: {
  section: ShownSection;
  hostName: (environmentId: string) => string;
  jobName: (sector: SectorKey) => string;
  phaseOf: (key: string) => RowPhase;
  stop: string | null;
  offline: ReadonlySet<string>;
}) {
  // The rows the list began with, and those his own unfold showed, stand at once; one that arrives while he looks lands.
  // A box of the section's own, read and written while it renders.
  "use no memo";
  const [known] = useState<{ keys: Set<string> | null; folded: number }>(() => ({ keys: null, folded: 0 }));
  const folded = section.more + section.earlier;
  if (section.state !== "rows") known.keys = null;
  else if (known.keys === null || folded < known.folded) known.keys = new Set(section.rows.map((row) => row.key));
  known.folded = folded;
  const lands = (key: string): boolean => known.keys !== null && !known.keys.has(key);
  // A host that did not answer is said, and the section never says "nothing" beside it; nor while a read it needs is
  // lost to a host that is offline (the page's foot names the host).
  const unknown = (section.failed.length > 0 || section.away || !!section.left) && section.state !== "rows";
  return (
    <section aria-label={section.title} data-today-section={section.id} className="mt-6 flex flex-col first:mt-0">
      <h2 className="flex h-7 items-center px-3 text-xs font-medium text-muted-foreground">{section.title}</h2>
      {section.failed.map((failure) => (
        <HostLine key={`${failure.environmentId}:${failure.said ?? ""}:${failure.error}`} failure={failure} name={hostName(failure.environmentId)} />
      ))}
      {/* Bones while the section has never answered: its own rows drawn from a sample, in the shape its rows take. */}
      <Region loading={section.state === "bones"} label={`Loading ${section.title}`} bones={() => <SampleRows shape={section.bones} className="-mb-0.5" />}>
        {section.state === "empty" ? (
          unknown || !section.empty ? null : <p className={cn("flex h-8 items-center pe-3 text-[13px] text-muted-foreground", TITLE_EDGE)}>{section.empty}</p>
        ) : section.state === "rows" ? (
          // Each row carries the 2px under it, and the list gives the last one's back.
          <div role="list" className="-mb-0.5 flex flex-col">
            {section.earlier > 0 ? <FoldLine which="earlier" section={section.id} label={`${section.earlier} earlier`} stop={stop} /> : null}
            {section.rows.map((row) => (
              <TodayRowSlot key={row.key} row={row} tickHeld={row.lead?.kind === "tick" && offline.has(row.workspace?.environmentId ?? "")} job={row.job ?? (row.sector ? jobName(row.sector) : null)} phase={phaseOf(row.key)} lands={lands(row.key)} current={row.key === stop} />
            ))}
            {section.more > 0 ? <FoldLine which="more" section={section.id} label={`${section.more} more`} stop={stop} /> : null}
            {/* A read some job needs is still out: the rows that came are usable, and one row's bones say more may come. */}
            {section.partial ? (
              <div role="listitem">
                <Bones label={`Loading more of ${section.title}`}>
                  <SampleRows shape={section.bones} rows={1} />
                </Bones>
              </div>
            ) : null}
          </div>
        ) : null}
      </Region>
      {section.note ? <p className={cn("flex min-h-8 items-center pe-3 text-[13px] text-muted-foreground", TITLE_EDGE)}>{section.note}</p> : null}
    </section>
  );
}

/**
 * "4 more", "2 earlier": one muted line on the titles' edge that unfolds its
 * rows in place. It is a stop of the page's one list, in its place among
 * the rows, so the arrows reach it and Enter opens it.
 */
function FoldLine({ which, section, label, stop }: { which: "more" | "earlier"; section: string; label: string; stop: string | null }) {
  const key = foldKey(which, section);
  return (
    <div role="listitem" className={ROW_SLOT}>
      <ItemButton
        size="xs"
        aria-expanded={false}
        data-roving-key={key}
        tabIndex={key === stop ? 0 : -1}
        onClick={() => unfold(which, section)}
        className={cn("h-7 rounded-md border-0 py-0 pe-3 text-xs text-muted-foreground transition-none hover:bg-foreground/5 hover:text-foreground", TITLE_EDGE)}
      >
        {label}
      </ItemButton>
    </div>
  );
}

/** What a section's bones are drawn from: three rows of the shape its rows take (`TodaySection.bones`), a job's name and a time on each. */
const SAMPLE_TITLES = ["Confirm Friday's court booking", "Send the crew schedule", "Review the spring league bracket with Dana"];
const NO_PRESS = () => {};
const sampleRows = (shape: TodaySection["bones"]): TodayRow[] =>
  SAMPLE_TITLES.map((title, i) => ({
    key: `sample:${i}`,
    section: "sample",
    sector: "purdue",
    job: "RecWell",
    title,
    when: "2:00 PM",
    ...(shape === "lines" ? { detail: "CoRec 2212, with Dana Reyes" } : {}),
    ...(shape === "tick" ? { lead: { kind: "tick" as const, label: title, run: async () => {} } } : {}),
    open: NO_PRESS,
  }));

/** A section's rows drawn from the sample, at rest, each in its slot as the list holds it, so nothing under them moves when it answers. */
function SampleRows({ shape, rows = 3, className }: { shape?: TodaySection["bones"]; rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col", className)}>
      {sampleRows(shape)
        .slice(0, rows)
        .map((row) => (
          <div key={row.key} data-today-bone={shape ?? "line"} className={ROW_SLOT}>
            <TodayRowView row={row} job={row.job ?? null} />
          </div>
        ))}
    </div>
  );
}

/**
 * The page's one line while the LifeOS session is down, in its true state's shared words and with the one press that
 * can help (`downPress`): silence, LifeOS's or the host's, is the failed line with Retry; a sign-in missing or refused is
 * muted with Sign in, and one that waits for his approval with Show the code, where this window may sign the host in;
 * Work off is muted with Open Settings where this window may turn it on; else who can. A computer the host keeps LifeOS
 * from is muted, with none.
 */
function LifeosLine({ down, environmentId, host, retry }: { down: LifeosDown; environmentId: string; host: string | null; retry: (() => void | Promise<void>) | undefined }) {
  const { press, elsewhere } = useDownPress(down, environmentId);
  const { action, dialog } = useDownAction(press, environmentId, retry);
  return (
    <>
      <PageLine failed={downIsSilence(down)} word={downWords(down, host)} note={elsewhere ?? undefined} action={action} />
      {dialog}
    </>
  );
}

/**
 * A read that did not come back, said in the section it feeds. "Did not
 * answer" is the wait running out; any other cause is said beside it, and a
 * read the host is not at fault for has its own words (`said`).
 */
function HostLine({ failure, name }: { failure: TodayFailure; name: string }) {
  const linkDown = useHostLinkDown(failure.environmentId);
  if (linkDown) return <PageLine word={linkDown} note={failure.said} />;
  if (failure.down === "off" || lifeosStateOf(failure.error) === "off") {
    return <LostLine down="off" failure={failure} name={name} />;
  }
  if (failure.down) return <LostLine down={failure.down} failure={failure} name={name} />;
  // A job's session on another host waits on that host's LifeOS: the wait, the computer named, what it left out, no press.
  if (failure.waits) return <PageLine waits word={connectingWords(name)} note={failure.said} />;
  // The state is the word, whole; what to do about it is the muted detail, which gives way first on a narrow page.
  const [word, detail] = failure.said ? [failure.said] : splitFirst(hostFailureWords(failure.error, name));
  return <PageLine failed word={word!} detail={detail} action={failure.retry ? { label: "Retry", run: failure.retry } : undefined} />;
}

/**
 * A job's rows read through a session on another host that is down: the session's state by the rule (`downWords`, the
 * computer named) and its press (`useDownPress`), then the rows it left out. Retry asks that host again; a computer the
 * host keeps LifeOS from has no press. The working jobs' rows stay above it.
 */
function LostLine({ down, failure, name }: { down: LifeosDown; failure: TodayFailure; name: string }) {
  const { press, elsewhere } = useDownPress(down, failure.environmentId);
  const word = downWords(down, name);
  const { action, dialog } = useDownAction(press, failure.environmentId, failure.retry);
  return (
    <>
      {/* What it left out is its own muted line under the state: the computer's name and the jobs both stay whole. */}
      {downIsSilence(down) ? <PageLine failed word={word} note={failure.said} action={action} /> : <PageLine word={word} note={[failure.said, elsewhere]} action={action} />}
      {dialog}
    </>
  );
}

/** "Work is off on the box. Turn it on in Settings, Work." as its first sentence and the rest. */
const splitFirst = (line: string): [string, string?] => {
  const at = line.indexOf(". ");
  return at < 0 ? [line] : [line.slice(0, at + 1), line.slice(at + 2)];
};

/**
 * A host's failed read in one true line: "did not answer" only for a wait that ran out; else the error as Work says it
 * (`workErrorWords`: "The connection to Mac dropped. Try again once it is back."), never the host's raw text, and where it
 * has no plain words, that the host could not read this part.
 */
export function hostFailureWords(error: string, name: string): string {
  if (TIMEOUT_WORDS.test(error)) return `${name} did not answer`;
  return workErrorWords(error, { host: nameInLine(name) }) || `${name} could not read this`;
}

/**
 * The state line's shape inside the column (docs/DESIGN.md "The state
 * line"), on the rows' own grid: 32px, the failed mark in the lead, the
 * words on the titles' edge with a muted detail, one action whose label
 * ends on the facts' edge. A fault leads with the mark; a sign-in that is
 * only missing is plain muted words; a wait leads with a spinner and has no
 * press.
 */
function PageLine({ word, detail, note, failed = false, waits = false, action }: { word: string; detail?: string; note?: string | readonly (string | null | undefined)[]; failed?: boolean; waits?: boolean; action?: { label: string; run: () => void | Promise<void> } }) {
  const [running, setRunning] = useState(false);
  return (
    <div data-view-state={failed ? "failed" : waits ? "waits" : "needs"} role="status" aria-busy={waits || undefined} className={cn("min-h-8 items-center px-3 py-1 leading-5", ROW_GRID)}>
      <span className="flex h-5 items-center justify-center">{failed ? <StatusMark state="failed" word={false} aria-hidden /> : waits ? <Spinner aria-hidden className="size-3.5 text-muted-foreground" /> : null}</span>
      {/* The words and their one press share the three columns after the mark: the words take all the room up to the
          press, whose label ends on the facts' edge, so a narrow page wraps them only where they truly run out. */}
      <span className="col-span-3 flex min-w-0 items-center gap-3 @max-[30rem]/today:col-span-2">
        {/* Cut on a narrow page, the detail is a Tab stop with its whole words in a tip (the canvas's `CutDetail`). A muted
            line is the state itself: it wraps, never cut. */}
        {failed ? (
          // The word is the state itself, a computer named in it: it wraps beside the press, never cut with no way to read it.
          // A note (what a down session left out) is a muted line of its own under it.
          <span className="flex min-w-0 flex-1 flex-col">
            <StatusMark state="failed" glyph={false} wrap word={word} detail={detail ? <CutDetail text={detail} /> : undefined} className="min-w-0" />
            {[note ?? []].flat().map((line) => (line ? <span key={line} data-page-line-note className="text-xs text-pretty text-muted-foreground">{line}</span> : null))}
          </span>
        ) : (
          <span data-page-line-words className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
            {word}
            {/* Who can, where this window may not: its own line under the state. */}
            {[note ?? []].flat().map((line) => (line ? <span key={line} className="block">{line}</span> : null))}
          </span>
        )}
        {action ? (
          <Button
            variant="ghost"
            size="xs"
            // The label, not the button's box, ends on the facts' edge.
            className="-me-2 shrink-0"
            disabled={running}
            onClick={() => {
              setRunning(true);
              void Promise.resolve(action.run())
                .catch(() => {})
                .finally(() => setRunning(false));
            }}
          >
            <BusyLabel busy={running} label={action.label} align="end" />
          </Button>
        ) : null}
      </span>
    </div>
  );
}
