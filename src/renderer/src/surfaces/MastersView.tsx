import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ageWords, finishWords } from "@shared/mastersMenu";
import { FinishWords } from "../components/finishWords";
import { etaLive, lateFact } from "@shared/etaWords";
import { pageRows, type PageNeed, type PageRow, type PageSub } from "@shared/mastersPage";
import { heldOf, type MastersState } from "@shared/mastersRules";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { ItemButton } from "@renderer/components/ui/item";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "@renderer/components/ui/press";
import { StatusMark } from "@renderer/components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { Region } from "@renderer/components/bones";
import { HeldTip } from "@renderer/components/heldTip";
import { CutTip, isCut } from "@renderer/components/cutTip";
import { HostGlyph } from "../chrome/HostGlyph";
import { Star } from "../chrome/icons";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { WorkspaceGlyph, workspaceLook } from "../chrome/WorkspaceGlyph";
import { useRovingList } from "../hooks/useRovingList";
import { useTabGroupLabels } from "../hooks/useTabGroupLabels";
import { cn } from "../lib/cn";
import { sameData, useKept } from "../lib/keptValue";
import { useHostHeld } from "../lib/connection/degraded";
import { registry } from "../lib/connection/registry";
import { hostWords, takesWork } from "@shared/hostState";
import { hostStateNow, useHostStatesKey } from "../lib/hostState";
import { capsMay } from "../lib/linkMay";
import { useMasters } from "../lib/masters";
import { masters as mastersFeed } from "../lib/native";
import { usePageEscape } from "../lib/pageEscape";
import { IS_MAC } from "../lib/platform";
import { resolveTabGroupLabel } from "../lib/tabGroups";
import { queueOrder } from "../lib/tcserver/commands";
import { opensMaster } from "@shared/batchWords";
import { sessionStore, useSessionMeta } from "../lib/tcserver/store";
import { aliasKeys } from "../lib/linkedRail";
import { useWorkspaces } from "../lib/tcserver/workspaces";
import { actionFailed } from "../lib/threadActionToast";
import { EmptyState } from "./SurfaceSkeleton";
import { NEEDS_FIRST, runAgainWords } from "./threads/master/boardModel";

/**
 * Masters (docs/LAYOUT.md "Masters"): every live master on every linked
 * host in one short list, over the thread area as the Inbox and Computers
 * are. It answers two things: what needs him, and whether anything is
 * stuck. Grouped by nothing and sorted by need (src/shared/mastersPage.ts).
 * A master with nothing for him is two lines, its title and its status in
 * its own words; one that needs him lists only those things under it, each
 * a press. No counts, no thread lists, no bars: the board is one press away.
 *
 * Every text stands on an edge it shares (DESIGN.md "Grounded text"): the
 * status under its title, that status's age under the row's mark, the
 * batch's finish under its workspace and how late it is under the finish.
 *
 * The rows come from the main process's watch (lib/masters.ts), which the
 * menu bar item reads too; this page asks no host and opens no board.
 */

/** The page's column: the container its rows measure. Under 480px the insets and gaps narrow and a workspace is its glyph alone; every line is still one line. */
const COLUMN = "@container/masters";
const INSET = "mx-auto w-full max-w-[720px] px-6 @max-[30rem]/masters:px-3";
/** What every line shares: its gaps, its ends and its radius. */
const LINE_BOX = "grid gap-x-3 rounded-md px-3 @max-[30rem]/masters:gap-x-2";
/** One grid for a master's lines: the 104px lead (its mark, its status's age under it), the words, then what stands at the line's end. Every title starts at one left edge. Under 480px the lead is the mark alone, 16px. */
const LINE = cn(LINE_BOX, "grid-cols-[6.5rem_minmax(0,1fr)_auto] @max-[30rem]/masters:grid-cols-[16px_minmax(0,1fr)_auto]");
/** A master's own row: its end is the 160px column its workspace, its finish and how late that is share. */
const MASTER_LINE = cn(LINE_BOX, "grid-cols-[6.5rem_minmax(0,1fr)_10rem] @max-[30rem]/masters:grid-cols-[16px_minmax(0,1fr)_auto]");
/** A sub-master's lines, which start at its master's title: a 16px lead for its mark, then its words. */
const SUB_LINE = cn(LINE_BOX, "grid-cols-[16px_minmax(0,1fr)_auto]");
/** A sub-master's step in: the lead and its gap, so its mark stands on its master's title's edge. */
const SUB_IN = "ps-[7.25rem] @max-[30rem]/masters:ps-6";
/** Under 480px a fact of the row's end column goes under the status instead, on the title's edge. */
const UNDER_WORDS = "@max-[30rem]/masters:col-span-2 @max-[30rem]/masters:col-start-2";
/** A word button in a 20px line: 20px tall, so a line with one keeps its 28px. */
const LINE_BUTTON = "h-5 shrink-0";

type Target = { hostId: string; id: string };

/** What the page reads of a host: its name, whether its link is down (its rows are as last heard) and then its one
 *  state as a sentence ("Mac mini is asleep"; src/shared/hostState.ts). */
export type HostFacts = { name: string; down: boolean; said?: string };

export interface MastersPageProps {
  rows: readonly PageRow[];
  now: number;
  /** No host has answered yet: bones. */
  loading?: boolean;
  hostOf: (hostId: string) => HostFacts;
  /** The master's workspace, its glyph and name, at the end of its title's line; nothing while the window does not know it. `whole`: for the row's tooltip, the name written out, never cut. */
  project?: (row: Target, whole?: boolean) => ReactNode;
  /** A master's or a batch thread's press: it opens that thread. */
  onOpen: (target: Target, master: boolean) => void;
  /**
   * A failed step's one press, Run again, at the end of its line: it is then the line's only control and the
   * arrows' stop. Null where he may not press it (his key may not send, the master's host is out of reach): the
   * line then opens the master, as the others do.
   */
  press?: (owner: Target & { title: string }, need: PageNeed, stop: LineStop) => ReactNode | null;
}

/** What a line's one control carries: the key the arrows find it by, whether it takes Tab, and the words that describe it. */
export type LineStop = { rovingKey: string; tabIndex: number; describedBy: string };

/** Whether a line's words are cut (a workspace's name hidden in the narrow column counts): measured on mount, on new words and on every resize. */
function useCut(text: string): { measure: (el: HTMLElement | null) => void; cut: boolean } {
  const [el, measure] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (!el) {
      setCut(false);
      return;
    }
    const read = () => setCut(isCut(el));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, text]);
  return { measure, cut };
}

/** A line's open control, laid over the whole line; its tooltip says the words whole only while a column cuts them. */
function OpenControl({ rovingKey, tabIndex, label, describedBy, onOpen, cut, children }: { rovingKey: string; tabIndex: number; label: string; describedBy?: string; onOpen: () => void; cut: boolean; children: ReactNode }) {
  return (
    <Tooltip disabled={!cut}>
      <TooltipTrigger render={<ItemButton data-row-open data-row-cut={cut || undefined} data-roving-key={rovingKey} tabIndex={tabIndex} aria-label={label} aria-describedby={describedBy} onClick={onOpen} className={ROW_OPEN} />} />
      <TooltipContent side="top" align="start">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One thing only he can do, on one line, with its one press: the line opens the master, or the batch thread that
 * asks; a failed step's line is Run again, and nothing else, where he may press it. A batch thread on a host out of
 * reach asks as last heard, and its line says so where its detail stood.
 */
function NeedLine({ need, owner, hostOf, stop, onOpen, press, line = LINE }: { need: PageNeed; owner: Target & { title: string }; hostOf: MastersPageProps["hostOf"]; stop: string | null; onOpen: MastersPageProps["onOpen"]; press?: MastersPageProps["press"]; /** the line's grid: a sub-master's lines have their own */ line?: string }) {
  const failed = need.kind === "step" || need.kind === "failure";
  const key = `${owner.hostId}:${owner.id}:${need.key}`;
  const tabIndex = key === stop ? 0 : -1;
  const far = need.kind === "thread" ? hostOf(need.open.hostId) : null;
  const detail = far?.down ? noLink(far) : need.detail;
  // Asked from a host out of reach (the thread's own, or its master's): as last heard, in the muted ink.
  const lastHeard = !!far?.down || hostOf(owner.hostId).down;
  const { measure, cut } = useCut(`${need.title}\n${detail ?? ""}`);
  const wordsId = useId();
  const control = need.step && press ? press(owner, need, { rovingKey: key, tabIndex, describedBy: wordsId }) : null;
  const words = (
    <span ref={control ? undefined : measure} id={wordsId} aria-hidden={control ? undefined : true} className={cn("truncate text-[13px] leading-5", control ? "" : ROW_SHOWS, failed ? "text-destructive" : lastHeard ? "text-muted-foreground" : "text-foreground")}>
      {need.title}
      {detail ? <span className="ms-2 text-muted-foreground">{detail}</span> : null}
    </span>
  );
  return (
    <div data-need={need.key} data-need-kind={need.kind} data-host-offline={far?.down || undefined} className={cn("min-h-7 items-center py-1", line, control ? "relative" : ROW_HOLDS)}>
      {control ? null : (
        <OpenControl rovingKey={key} tabIndex={tabIndex} label={detail ? `${need.title}, ${detail}` : need.title} onOpen={() => onOpen(need.open, need.kind !== "thread")} cut={cut}>
          {need.title}
          {detail ? <span className="block">{detail}</span> : null}
        </OpenControl>
      )}
      <span />
      {/* With Run again as the line's control the words take the pointer themselves, so a cut one still says itself whole. */}
      {control ? <CutTip text={need.title}>{words}</CutTip> : words}
      {control ? <span className={cn("flex items-center", ROW_CONTROLS)}>{control}</span> : <span />}
    </div>
  );
}

/** A sub-master that needs him, one step in under its master: its title, then its things. */
function SubBlock({ sub, host, hostOf, stop, onOpen, press }: { sub: PageSub; host: HostFacts; hostOf: MastersPageProps["hostOf"]; stop: string | null; onOpen: MastersPageProps["onOpen"]; press?: MastersPageProps["press"] }) {
  const { measure, cut } = useCut(sub.title);
  const key = `${sub.hostId}:${sub.id}`;
  const down = host.down ? noLink(host) : "";
  return (
    <div data-sub-master={sub.id} data-host-offline={host.down || undefined} className={cn("flex flex-col gap-0.5", SUB_IN)}>
      <div className={cn("min-h-7 items-center py-1", SUB_LINE, ROW_HOLDS)}>
        <OpenControl rovingKey={key} tabIndex={key === stop ? 0 : -1} label={[sub.title, "needs you", down].filter(Boolean).join(", ")} onOpen={() => onOpen(sub, true)} cut={cut}>
          {sub.title}
        </OpenControl>
        <span className={cn("flex h-5 items-center justify-center", ROW_SHOWS)}>
          <StatusMark state="waiting" word={false} aria-hidden className={host.down ? AS_LAST_HEARD : undefined} />
        </span>
        <span ref={measure} aria-hidden className={cn("truncate text-[13px] leading-5 font-medium", ROW_SHOWS, host.down ? "text-muted-foreground" : "text-foreground", !down && "col-span-2")}>
          {sub.title}
        </span>
        {/* Its own host out of reach, under a master in reach: what it asks is as last heard, and the line says so. */}
        {down ? (
          <span aria-hidden data-row-when className={cn("text-xs leading-5 text-muted-foreground", ROW_SHOWS)}>
            {down}
          </span>
        ) : null}
      </div>
      {sub.needs.map((need) => (
        <NeedLine key={need.key} need={need} owner={sub} hostOf={hostOf} stop={stop} onOpen={onOpen} press={press} line={SUB_LINE} />
      ))}
    </div>
  );
}

/** A mark of a host out of reach: what it says is as last heard, so it takes the muted ink, never its state's colour. */
const AS_LAST_HEARD = "text-muted-foreground";

/** A host whose link is down, in its one state's words: "The box is offline", "Mac mini is asleep". */
const noLink = (host: HostFacts): string => host.said ?? hostWords({ name: host.name, own: false, link: { is: "offline", since: null } }).sentence;

const MARK_WORD: Record<PageRow["mark"], string> = { waiting: "needs you", failed: "failed", done: "finished", working: "working", paused: "paused", queued: "queued", stopped: "stopped", idle: "" };

/**
 * One master: its mark, its title and its workspace on the first line; under
 * each, on that one's own edge, the status's age, the status in its own
 * words, and when its batch will be done, with how late that is under it.
 * Under the row, only what only he can do, and a sub-master that needs him.
 * A host out of reach keeps its masters as last heard: muted by the title,
 * never by opacity, with the link's words under its workspace and no age.
 */
type BlockProps = { row: PageRow; now: number; host: HostFacts; hostOf: MastersPageProps["hostOf"]; /** the line that holds the list's one tab stop */ stop: string | null } & Pick<MastersPageProps, "project" | "onOpen" | "press">;

/** A row's own facts, by value: the rows are built again on every push and each minute. */
const sameBlock = (a: BlockProps, b: BlockProps): boolean =>
  a.now === b.now && a.stop === b.stop && a.host === b.host && a.hostOf === b.hostOf && a.project === b.project && a.onOpen === b.onOpen && a.press === b.press && sameData(a.row, b.row);

const MasterBlock = memo(function MasterBlock({ row, now, host, hostOf, stop, project, onOpen, press }: BlockProps) {
  const key = `${row.hostId}:${row.id}`;
  const projectId = useId();
  // A host out of reach says its rows as last heard: the link's words under its workspace, and no age.
  const down = host.down ? noLink(host) : "";
  const when = !down && row.at !== null ? ageWords(now - row.at) : "";
  // A finish from when it was last heard would be a wrong time. One whose moment has passed with no new one is no time either.
  const finish = row.eta && !host.down && etaLive(row.eta, now) ? row.eta : null;
  const late = lateFact(finish);
  // The host's finish counts none of his time: beside something that waits on him (its own, or a sub-master's) it says so.
  const needsFirst = finish && (row.needs.length > 0 || row.subs.length > 0) ? NEEDS_FIRST : "";
  // A fact that comes or goes under the workspace narrows the status without resizing the row: read the cut again then.
  const { measure, cut } = useCut(`${row.title}\n${row.line}\n${finish ? "finish" : ""}\n${needsFirst}\n${down}`);
  const said = [row.title, MARK_WORD[row.mark], row.line, finish ? finishWords(finish, now) : "", needsFirst, down || when].filter(Boolean).join(", ");
  return (
    // A master with lines under it stands 8px further from the next: the lines are its own.
    <div role="listitem" data-master={row.id} data-tier={row.tier} data-host-offline={host.down || undefined} className={cn("flex flex-col gap-0.5", (row.needs.length > 0 || row.subs.length > 0) && "pb-2")}>
      <div ref={measure} className={cn("min-h-12 items-start py-1.5", MASTER_LINE, ROW_HOLDS)}>
        <OpenControl rovingKey={key} tabIndex={key === stop ? 0 : -1} label={said} describedBy={project ? projectId : undefined} onOpen={() => onOpen(row, true)} cut={cut}>
          {row.title}
          <span className="block">{row.line}</span>
          {/* The workspace too, written out: its name is cut in its column, and is its glyph alone in the narrow one. */}
          {project ? <span className="mt-1 flex">{project(row, true)}</span> : null}
        </OpenControl>
        <span className={cn("col-start-1 row-start-1 flex h-5 items-center", ROW_SHOWS)}>
          <StatusMark state={row.mark} still word={false} aria-hidden className={host.down ? AS_LAST_HEARD : undefined} />
        </span>
        <span data-row-title aria-hidden className={cn("col-start-2 row-start-1 truncate text-[13px] leading-5 font-medium", ROW_SHOWS, host.down ? "text-muted-foreground" : "text-foreground")}>
          {row.title}
        </span>
        <span id={projectId} className={cn("col-start-3 row-start-1 flex h-5 min-w-0 items-center", ROW_SHOWS)}>
          {project?.(row)}
        </span>
        {/* The status under its title and its age under the mark, each on its own column's edge. Under 480px the lead is the mark alone, so the two share the second line: the status, then its age at the line's end. */}
        <span aria-hidden className={cn("pointer-events-none contents @max-[30rem]/masters:row-start-2 @max-[30rem]/masters:flex @max-[30rem]/masters:min-w-0 @max-[30rem]/masters:items-baseline @max-[30rem]/masters:gap-2", UNDER_WORDS)}>
          <span data-row-line className={cn("relative col-start-2 row-start-2 min-w-0 truncate text-xs leading-4 text-muted-foreground @max-[30rem]/masters:flex-1", !finish && !down && "col-span-2")}>
            {row.line}
          </span>
          {when ? (
            <span data-row-when className="relative col-start-1 row-start-2 min-w-0 truncate text-xs leading-4 text-muted-foreground tabular-nums @max-[30rem]/masters:shrink-0">
              {when}
            </span>
          ) : null}
        </span>
        {/* Under its workspace, on that column's edge: the link's words for a host out of reach, whole (a long name wraps), where a finish would stand. */}
        {down ? (
          <span aria-hidden data-row-when className={cn("col-start-3 row-start-2 min-w-0 text-xs leading-4 break-words text-muted-foreground @max-[30rem]/masters:row-start-3", UNDER_WORDS, ROW_SHOWS)}>
            {down}
          </span>
        ) : null}
        {/* When its batch will be done, under its workspace on that column's edge, and how late that is under it. A long one (a day, a zone) wraps in its column. */}
        {finish ? (
          <span aria-hidden data-row-finish className={cn("col-start-3 row-start-2 min-w-0 text-xs leading-4 text-foreground tabular-nums @max-[30rem]/masters:row-start-3", UNDER_WORDS, ROW_SHOWS)}>
            <FinishWords at={finish.at} now={now} />
          </span>
        ) : null}
        {late ? (
          <span aria-hidden data-row-late className={cn("col-start-3 row-start-3 text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums @max-[30rem]/masters:row-start-4", UNDER_WORDS, ROW_SHOWS)}>
            {late}
          </span>
        ) : null}
        {/* Under the finish on its edge, in his colour: the time holds only once he has acted. */}
        {needsFirst ? (
          <span aria-hidden data-row-needs-first className={cn("col-start-3 text-xs leading-4 font-medium whitespace-nowrap text-warning", late ? "row-start-4 @max-[30rem]/masters:row-start-5" : "row-start-3 @max-[30rem]/masters:row-start-4", UNDER_WORDS, ROW_SHOWS)}>
            {needsFirst}
          </span>
        ) : null}
      </div>
      {row.needs.map((need) => (
        <NeedLine key={need.key} need={need} owner={row} hostOf={hostOf} stop={stop} onOpen={onOpen} press={press} />
      ))}
      {row.subs.map((sub) => (
        <SubBlock key={`${sub.hostId}:${sub.id}`} sub={sub} host={hostOf(sub.hostId)} hostOf={hostOf} stop={stop} onOpen={onOpen} press={press} />
      ))}
    </div>
  );
}, sameBlock);

/** The workspace at the end of a master's line: its glyph and its name in a column the eye can run down, its host's glyph where rows span hosts. Under 480px the glyph alone. */
export function ProjectMark({ glyph, name, host, whole = false }: { glyph: ReactNode; name: string; host?: ReactNode; /** In a tooltip: the name written out in the tooltip's own ink, wrapping, never cut. */ whole?: boolean }) {
  if (whole)
    return (
      <span data-tip-project className="flex min-w-0 items-start gap-2">
        {glyph}
        <span className="min-w-0 break-words">{name}</span>
      </span>
    );
  return (
    <span data-row-project className="flex w-40 min-w-0 items-center gap-2 text-xs text-muted-foreground @max-[30rem]/masters:w-auto">
      {glyph}
      <span className="min-w-0 flex-1 truncate @max-[30rem]/masters:sr-only">{name}</span>
      {host}
    </span>
  );
}

/** Every pressable line's key, top to bottom: the list is one tab stop and the arrows walk it. */
function lineKeys(rows: readonly PageRow[]): string[] {
  const keys: string[] = [];
  for (const row of rows) {
    const key = `${row.hostId}:${row.id}`;
    keys.push(key, ...row.needs.map((n) => `${key}:${n.key}`));
    for (const sub of row.subs) {
      const subKey = `${sub.hostId}:${sub.id}`;
      keys.push(subKey, ...sub.needs.map((n) => `${subKey}:${n.key}`));
    }
  }
  return keys;
}

const SAMPLE_ROWS: PageRow[] = [
  { hostId: "", id: "a", title: "Docket Philosophy", tier: "working", mark: "working", line: "Four of nine have landed and the gate runs on the merged tree.", at: 0, needs: [], subs: [] },
  { hostId: "", id: "b", title: "Update 39 Master", tier: "working", mark: "working", line: "Landing the last three lanes, then the gate.", at: 0, needs: [], subs: [] },
  { hostId: "", id: "c", title: "Update 40 Master", tier: "working", mark: "working", line: "Paused until the Mac is back.", at: 0, needs: [], subs: [] },
];
const SAMPLE_HOST: HostFacts = { name: "", down: false };
const sampleHost = (): HostFacts => SAMPLE_HOST;
const noOpen = (): void => {};

/** The list, drawn from sample rows for its bones. */
function SampleRows() {
  return (
    <div className="flex flex-col gap-2">
      {SAMPLE_ROWS.map((row) => (
        <MasterBlock key={row.id} row={row} now={60_000} host={SAMPLE_HOST} hostOf={sampleHost} stop={null} onOpen={noOpen} />
      ))}
    </div>
  );
}

/** The page's body: the list, its bones before any host has answered, or its one empty state. */
export function MastersPage({ rows, now, loading = false, hostOf, project, onOpen, press }: MastersPageProps) {
  const keys = useMemo(() => lineKeys(rows), [rows]);
  const [focused, setFocused] = useState<string | null>(null);
  const { listRef, onRowKeyDown } = useRovingList<HTMLDivElement>({ keys, selected: focused, onSelect: setFocused });
  // The line that takes Tab: the one the arrows are on, else the first (useRovingList's own rule, as a key a row can compare).
  const stop = focused !== null && keys.includes(focused) ? focused : (keys[0] ?? null);
  // Opened by a key: the first line takes the focus once there is one, so Enter opens what needs him most and the arrows walk on.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || keys.length === 0) return;
    landed.current = true;
    const at = document.activeElement;
    if (at && at !== document.body && listRef.current?.contains(at)) return;
    listRef.current?.querySelector<HTMLElement>("[data-roving-key]")?.focus({ preventScroll: true });
  }, [keys.length, listRef]);
  // The focused line may leave with a push (an item answered, a step run again): the focus goes to the line that
  // took its place, never out of the list.
  // Its control may also be swapped under the same key (Run again gives way to the line when its host drops): then
  // the focus goes to the control that now stands there. Read after every commit; it moves nothing while the
  // focus is where it was.
  const hadFocus = useRef(false);
  const before = useRef(keys);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = keys;
    const list = listRef.current;
    if (focused === null || !hadFocus.current || !list || list.contains(document.activeElement)) return;
    const next = keys.includes(focused) ? focused : keys[Math.min(Math.max(was.indexOf(focused), 0), keys.length - 1)];
    if (next === undefined) {
      hadFocus.current = false;
      return;
    }
    if (next !== focused) setFocused(next);
    list.querySelector<HTMLElement>(`[data-roving-key="${CSS.escape(next)}"]`)?.focus({ preventScroll: true });
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).hasAttribute("data-roving-key")) onRowKeyDown(event);
  };
  if (!loading && rows.length === 0)
    return (
      <div data-masters-empty className="flex min-h-0 flex-1 flex-col">
        <EmptyState title="No masters at work" line="Masters show here while they work or need you" />
      </div>
    );
  return (
    <div data-masters-scroll className={cn("flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]", COLUMN)}>
      <div className={cn("py-6", INSET)}>
        <Region loading={loading && rows.length === 0} label="Loading masters" bones={() => <SampleRows />}>
          <div
            ref={listRef}
            role="list"
            aria-label="Masters"
            onKeyDown={onKeyDown}
            onFocus={(event) => {
              const key = (event.target as HTMLElement).getAttribute("data-roving-key");
              if (!key) return;
              hadFocus.current = true;
              setFocused(key);
            }}
            onBlur={(event) => {
              // He moved the focus out of the list himself; a line that left with a push fires no blur.
              if (!event.currentTarget.contains(event.relatedTarget)) hadFocus.current = false;
            }}
            className="flex flex-col gap-2"
          >
            {rows.map((row) => (
              <MasterBlock key={`${row.hostId}:${row.id}`} row={row} now={now} host={hostOf(row.hostId)} hostOf={hostOf} stop={stop} project={project} onOpen={onOpen} press={press} />
            ))}
          </div>
        </Region>
      </div>
    </div>
  );
}

/** The page's 40px header: the masters' glyph and the page's name, and nothing else. */
export function MastersHeader({ besideRail = false, onClose, onToggleSidebar }: { besideRail?: boolean; onClose?: () => void; onToggleSidebar?: () => void }) {
  return (
    <div className="flex h-10 shrink-0 items-center border-b border-border select-none" data-tauri-drag-region="deep">
      {IS_MAC && !besideRail && onClose ? <div className="w-[78px] shrink-0" /> : null}
      {besideRail || !onClose || !onToggleSidebar ? null : <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />}
      <h1 className="m-0 flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px] font-medium">
        <Star aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">Masters</span>
      </h1>
      {IS_MAC || !onClose ? null : <WindowControls />}
    </div>
  );
}

/** A master's workspace as the rail names and draws it, from this window's own lists; nothing while it holds no row for the master. */
function MasterProject({ id, whole = false }: { id: string; whole?: boolean }) {
  const meta = useSessionMeta(id);
  const workspaces = useWorkspaces();
  const labels = useTabGroupLabels();
  const workspace = meta?.workspaceId ? workspaces.find((w) => w.id === meta.workspaceId) : undefined;
  if (!meta || !workspace) return null;
  const key = aliasKeys(workspaces).workspaceId(workspace.id);
  const look = workspaceLook(key);
  return (
    <ProjectMark
      glyph={<WorkspaceGlyph logoPath={look.logoPath} mascotName={look.mascotName} color={look.color} projectKey={key} workspaceId={workspace.id} className="size-3.5 shrink-0" mascotClassName="size-3 shrink-0" />}
      name={resolveTabGroupLabel(key, labels, workspace.name)}
      host={<HostGlyph environmentId={meta.environmentId} />}
      whole={whole}
    />
  );
}

/**
 * This window's name for the host the main process calls `hostId`: `local`
 * for this machine's server (whose hello carries its real id), a saved host
 * by its own id (tcserver/store.ts `attachedEnvironmentFor`'s rule, read
 * from the links' live state so a host that joins later is found).
 */
function hostKeyIn(statuses: ReadonlyMap<string, { lastHello?: { environmentId?: string } | null }>, hostId: string): string {
  if (statuses.has(hostId)) return hostId;
  for (const [id, status] of statuses) if (status.lastHello?.environmentId === hostId) return id;
  return hostId;
}

/**
 * A failed step's press: Run again, his word to the master, which runs the
 * batch (the board's own press says the same words). Its line has no other
 * control, so it carries the line's place among the arrows' stops. Once the
 * word is sent he has seen that step's failure, and that alone: the line
 * leaves, here and in the menu bar item, and comes back only if the step
 * fails again. Held, with
 * the link's words, while this window's link to the master's host is away.
 */
function RunAgain({ owner, hostKey, step, stop, onOpenMaster }: { owner: Target & { title: string }; hostKey: string; step: string; stop: LineStop; onOpenMaster: () => void }) {
  const held = useHostHeld(hostKey);
  const [busy, setBusy] = useState(false);
  const run = () => {
    if (busy) return;
    setBusy(true);
    void sessionStore
      .ready()
      .then(() => {
        // A master this window has not listed yet (its host's list is still on its way) is held by a provisional entry, as a press from the menu bar item is.
        if (!sessionStore.get(owner.id)) sessionStore.provisional(owner.id, hostKey);
        // An order, never an answer: refused while the master waits on a question (it then says so).
        return queueOrder(owner.id, runAgainWords(step));
      })
      .then(() => mastersFeed.ack(owner.hostId, owner.id, "step"))
      .catch((err: unknown) => {
        actionFailed("ask for it again", owner.title, err);
        // The master waits on a question, or its host takes no orders: nothing went, and the master opens.
        if (opensMaster(err)) onOpenMaster();
      })
      .finally(() => setBusy(false));
  };
  return (
    <HeldTip held={held}>
      <Button variant="secondary" size="xs" data-roving-key={stop.rovingKey} tabIndex={stop.tabIndex} aria-describedby={stop.describedBy} className={LINE_BUTTON} onClick={run} disabled={busy || !!held} aria-busy={busy || undefined} data-run-again>
        <BusyLabel busy={busy} label="Run again" />
      </Button>
    </HeldTip>
  );
}

interface Props {
  besideRail?: boolean;
  onClose: () => void;
  onToggleSidebar: () => void;
  /** Open a thread on the host the main process names, as a press on a master in the menu bar item does. */
  onOpenThread: (sessionId: string, hostId: string) => void;
}

/** A host the state does not name (it left the saved list as the rows were built): in reach, by its id; one object a host. */
const UNNAMED = new Map<string, HostFacts>();
const unnamedHost = (hostId: string): HostFacts => UNNAMED.get(hostId) ?? UNNAMED.set(hostId, { name: hostId, down: false }).get(hostId)!;

/** Each host's facts, one object a host for as long as they read the same, so a row redraws only when its own host moved. */
/** A down host's sentence: its one state where this window holds it and finds it unable to take work, else offline. */
function downSaid(host: { id: string; name: string }): string {
  const state = hostStateNow(host.id);
  return hostWords(state && !takesWork(state.link) ? state : { name: host.name, own: false, link: { is: "offline", since: null } }).sentence;
}

function useHostFacts(hosts: MastersState["hosts"]): (hostId: string) => HostFacts {
  const kept = useKept(hosts, sameData);
  // A computer's state moving (asleep, signed out) words its rows again; its load does not.
  const states = useHostStatesKey();
  return useMemo(() => {
    void states;
    const facts = new Map<string, HostFacts>(kept.map((h) => [h.id, h.up ? { name: h.name, down: false } : { name: h.name, down: true, said: downSaid(h) }]));
    return (hostId) => facts.get(hostId) ?? unnamedHost(hostId);
  }, [kept, states]);
}

export function MastersView({ besideRail = false, onClose, onToggleSidebar, onOpenThread }: Props) {
  const { state, now } = useMasters();
  const rows = useMemo(() => pageRows(heldOf(state), now), [state, now]);
  usePageEscape(onClose, { fields: "blur" });
  const hostOf = useHostFacts(state.hosts);
  const onOpen = useCallback(
    (target: Target, master: boolean) => {
      // His press on a master sees its failure, here and in the menu bar item.
      if (master) mastersFeed.ack(target.hostId, target.id);
      onClose();
      onOpenThread(target.id, target.hostId);
    },
    [onClose, onOpenThread],
  );
  const project = useCallback((row: Target, whole?: boolean) => <MasterProject id={row.id} whole={whole} />, []);
  // Run again where he may press it: his key may send to the master's host, and that host is in reach. The links are
  // read at the press's drawing, not subscribed: `hostOf` is new when a link opens or goes, and a retry's status moves
  // draw nothing (docket-perf.md "Host facts and far computers").
  const press = useCallback(
    (owner: Target & { title: string }, need: PageNeed, stop: LineStop) => {
      if (!need.step || hostOf(owner.hostId).down) return null;
      const statuses = registry.statuses();
      const hostKey = hostKeyIn(statuses, owner.hostId);
      if (!capsMay(statuses.get(hostKey)?.lastHello, "session.send")) return null;
      return <RunAgain owner={owner} hostKey={hostKey} step={need.step} stop={stop} onOpenMaster={() => onOpen(owner, true)} />;
    },
    [hostOf, onOpen],
  );
  return (
    <div role="region" aria-label="Masters" data-masters className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      <MastersHeader besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} />
      <MastersPage rows={rows} now={now} loading={!state.ready} hostOf={hostOf} project={project} onOpen={onOpen} press={press} />
    </div>
  );
}
