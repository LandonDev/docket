import { createContext, memo, useCallback, useContext, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, Clock } from "../../../chrome/icons";
import { Region } from "../../../components/bones";
import { CutTip } from "../../../components/cutTip";
import { HeldTip } from "../../../components/heldTip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { ItemButton } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { StatusMark } from "../../../components/ui/status";
import { Toggle } from "../../../components/ui/toggle";
import { cn } from "../../../lib/cn";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { clockTime } from "../../../lib/duration";
import { useSlowClock } from "../../../lib/turnClock";
import { moreWords, stampWords, stretchWords, type AccountItem, type LogLine } from "./accountModel";
import { FoldLine, GroupHeading } from "./boardParts";

/**
 * The rows of the board's Updates section (docs/LAYOUT.md "Master",
 * "Updates"), one component an `AccountItem`. An update is the master's
 * sentence beside its time: medium weight in the foreground while he has
 * not seen it (a row of its own says unread by weight, DESIGN.md "Unread is
 * not a state"), regular and muted once he has, as a landed row he has
 * seen is. A thread line is quieter and one line: the thread's
 * name, then its words; a thing that happened is a sentence with its
 * glyph. Every entry with a row behind it is a press that takes a transcript
 * to that moment: an update, the master's chat where it was posted; his
 * message, that message; a thread's line, that thread at its post or its
 * decision (what happened to a thread opens it as it stands). A fact of no
 * thread (a step's end, the batch's moved time) is plain text and does not
 * look pressable. The rule says when he last looked and holds Mark seen. A row's
 * time is how long ago while it is under an hour old and its clock time
 * after (`stampWords`): the time alone reads the board's half-minute clock
 * (`Stamp`), so a tick draws the times that changed and no row.
 * Nothing here knows the store: the list hands each row its item and its
 * presses.
 */

/** The time's column, then the line: every timed row of the account on one grid. */
// The time column, then the words: the rows' own lead column and its gap (master/columns.ts), so every sentence
// here starts on the edge every title under it starts on.
const GRID = "grid grid-cols-[72px_1fr] gap-x-2 px-2";
/** Who said a line, in a column of its own between the time and the words (docs/DESIGN.md "Grounded text": two
 *  texts of different weight share a line only when each stands in its own column): a thread's title, or "You". In
 *  a pane under 32rem there is no room for the column: the name stands over its words, on their edge. */
const WHO_GRID = "grid min-w-0 grid-cols-[132px_minmax(0,1fr)] gap-x-2 @max-[32rem]:grid-cols-1";
const WHO = "min-w-0 truncate font-medium text-foreground";
/** A line with no name (a thing that happened) keeps the column: its glyph stands where a name would, and its
 *  words start where every thread's do, so the list has two edges for words, the master's and everyone else's.
 *  Under 32rem the glyph leads its words on one line. */
const MARK_GRID = "grid min-w-0 grid-cols-[132px_minmax(0,1fr)] gap-x-2 @max-[32rem]:grid-cols-[auto_minmax(0,1fr)] @max-[32rem]:gap-x-1";

/** The moment a picture or a test stands at; absent, a time reads the board's clock. */
export const AccountNow = createContext<number | null>(null);

/** A row's time: "4 min ago" under an hour, "3:40 AM" after, changed in place as the clock passes. */
function Stamp({ at }: { at: number }) {
  const fixed = useContext(AccountNow);
  const tick = useSlowClock(usePaneVisible() && fixed === null);
  return (
    <time className="text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums">{stampWords(at, fixed ?? (tick || Date.now()))}</time>
  );
}

export type AccountPresses = {
  /** Show or hide the threads' lines. */
  onLines: () => void;
  /** List or hide his own messages; absent, the heading has no menu. */
  onMessages?: () => void;
  /** Open or close the unseen updates past the newest few. */
  onMore: () => void;
  /** Open or close what he has seen. */
  onEarlier: () => void;
  /** Open or close a stretch of updates folded under its newest, by the fold's key. */
  onStretch?: (key: string) => void;
  /** Read an older page. */
  onOlder: () => void;
  /** Read the account again after a failed read. */
  onRetry: () => Promise<unknown> | void;
  /** Mark everything up to `newest` seen, settling when the host has answered; absent for a key that may only read. */
  onMarkSeen?: (newest: number) => Promise<unknown>;
  /** Why Mark seen is held (the master's host out of reach, in the link's own words), as the board's other presses are. */
  held?: string | null;
  /** His order to the master to sum its past updates up in one, settling when the host has taken it (the rule's
   *  `summarizing` says the rest); absent where he may not write to the master, and on a host that has no such order. */
  onSummarize?: () => Promise<unknown>;
  /** Open the thread a line is about, at the moment of the line where it has a row there (`seq`: its post, its
   *  decision); absent, or false for this thread, the line is plain text. */
  onOpen?: (sessionId: string, seq?: number) => void;
  opens?: (sessionId: string) => boolean;
  /** Land on his message in the chat. */
  onJump?: (seq: number) => void;
  /** Land on the master's update in its chat, where it was posted; the update he pressed counts as seen (`at`). */
  onUpdate?: (seq: number, at: number) => void;
  /** Watch an unseen update's row until the answer is called: on screen long enough, it is seen (feedSeen.ts). */
  watch?: (el: Element, at: number) => () => void;
  /** The rule's element, until the answer is called: while it is off screen the head offers the way to it. */
  ruleRef?: (el: Element) => () => void;
  /** The section's heading word; absent, "Updates" (One Docket's master page calls it "Work log"). */
  label?: string;
  /** Hide the section, from its heading; absent, the heading has no such press (Classic's is in the board's menu). */
  onHide?: () => void;
  /** Show it again, from the line that stands in its place. */
  onShow?: () => void;
  /** Open a page the master made (a work log's `page` line). */
  onPage?: (pageId: string, title: string) => void;
  /** What a later lane draws at the end of an update or a thread line (a time): one short, uncut span. */
  aside?: (item: Extract<AccountItem, { kind: "update" | "said" }>) => ReactNode;
};

const SAMPLE: AccountItem[] = [
  { kind: "update", key: "s1", at: 0, text: "Offline reading is done: threads, notes and files open with no connection.", unseen: false },
  { kind: "update", key: "s2", at: 0, text: "Started the six threads from the plan. Storage comes first.", unseen: false },
];

/** Whether he is selecting text inside the row: a drag that ends on it copies words, and is no press. */
const selectingIn = (el: HTMLElement): boolean => {
  const selection = window.getSelection();
  return !!selection && !selection.isCollapsed && el.contains(selection.anchorNode);
};

function Update({ item, watch, onPress, aside }: { item: Extract<AccountItem, { kind: "update" }>; watch?: AccountPresses["watch"]; onPress?: AccountPresses["onUpdate"]; aside?: ReactNode }) {
  const { at, unseen, seq } = item;
  // An unseen update is watched while it is drawn; React calls the answer when the row leaves or its time changes.
  const seenWhenShown = useCallback((el: HTMLDivElement | null) => (el && unseen && watch ? watch(el, at) : undefined), [watch, at, unseen]);
  // The whole row is the press that takes the master's chat to where it said this. A div in a button's role, not a
  // button: its words stay his to select and copy, and a drag that selects them is no press.
  const press = seq !== undefined && onPress ? () => onPress(seq, at) : undefined;
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!selectingIn(e.currentTarget)) press?.();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    press?.();
  };
  return (
    // With no row to go to it is a stop for the keyboard only when something sends it here (the head's Show unseen
    // lands on the oldest unseen one).
    <div
      ref={seenWhenShown}
      role={press ? "button" : undefined}
      tabIndex={press ? 0 : -1}
      aria-label={press ? `Go to the ${item.summary ? "summary" : "update"} of ${clockTime(at)}${unseen ? ", not seen yet" : ""}: ${item.text}` : undefined}
      onClick={press ? onClick : undefined}
      onKeyDown={press ? onKeyDown : undefined}
      className={cn(GRID, "focus-ring rounded-md py-1", press && cn("cursor-default", ROW_PRESS))}
      data-account="update"
      data-unseen={unseen || undefined}
    >
      {/* A summary says so under its time, in the time column: the sentence keeps the updates' edge and its one weight. */}
      <span className="flex min-w-0 flex-col">
        <Stamp at={at} />
        {item.summary ? (
          <span className="text-xs leading-4 text-muted-foreground" data-summary>
            Summary
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-start gap-2">
        <CutTip text={item.text}>
          {/* Whole in a narrow pane: a third line there, since a cut sentence can say the opposite of the whole one. */}
          <span className={cn("line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 text-pretty @max-[32rem]:line-clamp-3", unseen ? "font-medium text-foreground" : "text-muted-foreground")}>{item.text}</span>
        </CutTip>
        {aside}
      </span>
      {unseen ? <span className="sr-only">Not seen yet</span> : null}
    </div>
  );
}

/** A thread line's words: two lines at every width, since a cut sentence can say the opposite of the whole one. */
const LINE_WORDS = "line-clamp-2 min-w-0 flex-1 text-pretty";

function Said({ item, presses, aside }: { item: Extract<AccountItem, { kind: "said" }>; presses: AccountPresses; aside?: ReactNode }) {
  const mark =
    item.mark === "done" ? <Check aria-hidden className="size-3.5 text-muted-foreground" /> : item.mark === "limit" ? <Clock aria-hidden className="size-3.5 text-muted-foreground" /> : item.mark === "failed" ? <StatusMark state="failed" word={false} aria-hidden /> : null;
  const body = (
    <>
      <Stamp at={item.at} />
      <span className={cn("min-h-5 text-xs leading-5", item.who || !item.mark ? WHO_GRID : MARK_GRID)}>
        {item.who ? (
          <CutTip text={item.who}>
            <span className={WHO} data-said-who>
              {item.who}
            </span>
          </CutTip>
        ) : item.mark ? (
          <span className="flex h-5 items-center" data-said-mark>
            {mark}
          </span>
        ) : (
          // A fact of no thread and no glyph: the name's column stays empty, and is gone where names stack.
          <span aria-hidden className="@max-[32rem]:hidden" />
        )}
        <span className="flex min-w-0 items-start gap-1">
          {item.who && item.mark ? <span className="flex h-5 shrink-0 items-center">{mark}</span> : null}
          <CutTip text={item.text}>
            <span className={cn(LINE_WORDS, item.mark === "failed" ? "text-foreground" : "text-muted-foreground")} data-said-text>
              {item.text}
            </span>
          </CutTip>
          {aside}
        </span>
      </span>
    </>
  );
  const open = item.sessionId && presses.onOpen && (presses.opens ? presses.opens(item.sessionId) : true) ? item.sessionId : null;
  if (!open) return <div className={cn(GRID, "py-0.5")} data-account="said" data-mark={item.mark ?? undefined}>{body}</div>;
  return (
    // At the moment of the line, where the thread has a row for it (its post, its decision); else as it stands now.
    <ItemButton size="xs" onClick={() => presses.onOpen?.(open, item.seq)} className={cn(GRID, "items-start gap-y-0 rounded-md border-0 py-0.5", ROW_PRESS)} data-account="said" data-mark={item.mark ?? undefined}>
      {body}
    </ItemButton>
  );
}

/** The word in the name's column for each of the work log's own lines: what happened, said once. The log is history:
 *  what still waits on him stands in Needs you above it, so nothing here is said in the warning tone. */
const LOG_WORD: Record<Exclude<LogLine, "said">, (item: Extract<AccountItem, { kind: "log" }>) => string> = {
  asked: () => "Asked you",
  page: () => "Made a page",
  need: (item) => (item.on ? "Raised" : "Cleared"),
  plan: (item) => (item.started ? "Started the plan" : "Run plan"),
};

/** Whether an element's text runs past its line clamp, measured as it is drawn and again as its width changes. */
function useClamped(): [(el: HTMLElement | null) => void, boolean] {
  const [clamped, setClamped] = useState(false);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, clamped];
}

/**
 * What the master said to him: its sentence on the updates' edge, in their ink (medium in the foreground while he
 * has not seen it, muted once he has). Three lines at most. Only words that run past them, or that the host cut, make
 * the row a press: it opens them whole in place, and words the host cut then have the rest one press further, in the
 * transcript. Words that fit are a plain row.
 */
function MasterSaid({ item, presses }: { item: Extract<AccountItem, { kind: "log" }>; presses: AccountPresses }) {
  const [whole, setWhole] = useState(false);
  const [clampRef, clamped] = useClamped();
  const opens = whole || clamped || !!item.more;
  const seq = item.seq;
  const toggle = () => setWhole((open) => !open);
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!selectingIn(e.currentTarget)) toggle();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    toggle();
  };
  return (
    <div
      role={opens ? "button" : undefined}
      tabIndex={opens ? 0 : undefined}
      aria-expanded={opens ? whole : undefined}
      // Named as an update is: its time, whether it is new to him, then its words, so a reader hears the sentence
      // (a label replaces the row's content, the sr-only "Not seen yet" with it).
      aria-label={opens ? `${clockTime(item.at)}${item.unseen ? ", not seen yet" : ""}: ${item.text}` : undefined}
      onClick={opens ? onClick : undefined}
      onKeyDown={opens ? onKeyDown : undefined}
      className={cn(GRID, "rounded-md py-1", opens && cn("focus-ring cursor-default", ROW_PRESS))}
      data-account="log"
      data-line="said"
      data-unseen={item.unseen || undefined}
    >
      <Stamp at={item.at} />
      <span className="flex min-w-0 flex-col items-start">
        <span
          ref={clampRef}
          className={cn("min-w-0 text-[13px] leading-5 text-pretty whitespace-pre-line", item.unseen ? "font-medium text-foreground" : "text-muted-foreground", !whole && "line-clamp-3")}
          data-said-text
        >
          {item.text}
        </span>
        {whole && item.more && seq !== undefined && presses.onJump ? (
          // The rest is in the transcript: its own row, one press away.
          <Button
            variant="ghost"
            size="xs"
            className="-ms-2 mt-0.5 font-normal text-muted-foreground"
            onClick={(e) => {
              e.stopPropagation();
              presses.onJump?.(seq);
            }}
          >
            Read the rest
          </Button>
        ) : null}
      </span>
      {item.unseen ? <span className="sr-only">Not seen yet</span> : null}
    </div>
  );
}

/**
 * A line only the work log holds. What the master said is `MasterSaid`. The others are a thing that happened, on the thread
 * lines' grid: its word in the name's column, what it names after it, all in history's ink. A card opens the
 * transcript at the card; a page opens the page.
 */
function Log({ item, presses }: { item: Extract<AccountItem, { kind: "log" }>; presses: AccountPresses }) {
  if (item.line === "said") return <MasterSaid item={item} presses={presses} />;
  const body = (
    <>
      <Stamp at={item.at} />
      <span className={cn("min-h-5 text-xs leading-5", WHO_GRID)}>
        <span className={WHO} data-said-who>
          {LOG_WORD[item.line](item)}
        </span>
        {item.text ? (
          <CutTip text={item.text}>
            <span className={cn(LINE_WORDS, "text-muted-foreground")} data-said-text>
              {item.text}
            </span>
          </CutTip>
        ) : (
          <span aria-hidden />
        )}
      </span>
    </>
  );
  const seq = item.seq;
  const pageId = item.pageId;
  const press =
    item.line === "page" && pageId && presses.onPage ? () => presses.onPage?.(pageId, item.text) : item.line === "asked" && seq !== undefined && presses.onJump ? () => presses.onJump?.(seq) : null;
  if (!press) return <div className={cn(GRID, "py-0.5")} data-account="log" data-line={item.line}>{body}</div>;
  return (
    <ItemButton size="xs" onClick={press} className={cn(GRID, "items-start gap-y-0 rounded-md border-0 py-0.5", ROW_PRESS)} data-account="log" data-line={item.line}>
      {body}
    </ItemButton>
  );
}

function You({ item, presses }: { item: Extract<AccountItem, { kind: "you" }>; presses: AccountPresses }) {
  const body = (
    <>
      <Stamp at={item.at} />
      <span className={cn("min-h-5 text-xs leading-5", WHO_GRID)}>
        <span className={WHO} data-said-who>
          You
        </span>
        <CutTip text={item.text}>
          <span className={cn(LINE_WORDS, "text-muted-foreground")} data-said-text>
            {item.text}
          </span>
        </CutTip>
      </span>
    </>
  );
  const seq = item.seq;
  if (seq === undefined || !presses.onJump) return <div className={cn(GRID, "py-0.5")} data-account="you">{body}</div>;
  // The timeline is the one place his messages show with their times: a press lands on it in the chat.
  return (
    <ItemButton size="xs" onClick={() => presses.onJump?.(seq)} aria-label={`Go to your message of ${clockTime(item.at)}: ${item.text}`} className={cn(GRID, "items-start gap-y-0 rounded-md border-0 py-0.5", ROW_PRESS)} data-account="you">
      {body}
    </ItemButton>
  );
}

/** "You last looked at 10:41 PM", "… yesterday at 10:41 PM", "… Fri, Dec 4 at 10:41 PM"; "New to you" before he ever
 *  looked; no words after a look that did not reach what stands above the rule. */
const lookedWords = (item: Extract<AccountItem, { kind: "rule" }>): string =>
  item.lookedAt > 0 ? `You last looked ${item.day ? `${item.day} ` : ""}at ${clockTime(item.lookedAt)}` : item.never ? "New to you" : "";

function Rule({ item, onMarkSeen, onSummarize, ruleRef, held = null }: { item: Extract<AccountItem, { kind: "rule" }>; onMarkSeen: AccountPresses["onMarkSeen"]; onSummarize: AccountPresses["onSummarize"]; ruleRef: AccountPresses["ruleRef"]; held?: string | null }) {
  const sight = useCallback((el: HTMLDivElement | null) => (el && ruleRef ? ruleRef(el) : undefined), [ruleRef]);
  const words = lookedWords(item);
  // Summarize is his order to the master: busy from the press until the host has taken it (an answer lost on the way,
  // until the host next says where it stands), then for as long as the master writes (`summarizing`, the host's word,
  // so a second window and a relaunch show it too). It cannot be pressed twice, and a refusal leaves it to press again.
  const [asking, setAsking] = useState(false);
  const summing = asking || !!item.summarizing;
  const summarize = () => {
    if (summing || held || !onSummarize) return;
    setAsking(true);
    void onSummarize()
      .catch(() => undefined)
      .finally(() => setAsking(false));
  };
  // The split goes when the host has answered: until then the press is busy, and a refusal leaves it to press again.
  const [busy, setBusy] = useState(false);
  const mark = () => {
    if (busy || held || !onMarkSeen) return;
    setBusy(true);
    void onMarkSeen(item.newest)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  const offered = !!item.summarize && !!onSummarize;
  return (
    // With two presses at its end a pane under 32rem has no room for the words beside them: they take a line of
    // their own there, and the rule with its presses is the line under it.
    <div ref={sight} className={cn("flex h-8 items-center gap-2 px-2", offered && words && "@max-[32rem]:h-auto @max-[32rem]:flex-wrap @max-[32rem]:gap-y-0 @max-[32rem]:pt-1")} data-account="rule">
      {/* In the narrowest pane a long day gives way to the press, whole on hover. */}
      {words ? (
        <CutTip text={words}>
          <span className={cn("min-w-0 truncate text-xs font-medium text-muted-foreground", offered && "@max-[32rem]:basis-full")}>{words}</span>
        </CutTip>
      ) : null}
      <span aria-hidden className="h-px min-w-4 flex-1 bg-border" />
      {/* Offered while more than two updates are unseen, and gone with them: the one press on the board that asks
          the master to write. In the foreground, where Mark seen beside it is muted: he asked for a button he can see. */}
      {item.summarize && onSummarize ? (
        // Held with Mark seen while the master's host is out of reach: an order it cannot take is not offered as one.
        <HeldTip held={held} className="shrink-0">
          <Button variant="ghost" size="xs" className="shrink-0 font-normal" onClick={summarize} disabled={summing || !!held} aria-busy={summing || undefined} data-summarize>
            <BusyLabel busy={summing} label="Summarize" align="end" />
          </Button>
        </HeldTip>
      ) : null}
      {onMarkSeen ? (
        // Its word ends on the clock column's edge, as the heading's press does: the spinner's room is before it.
        <HeldTip held={held} className="shrink-0">
          <Button variant="ghost" size="xs" className="-me-2 shrink-0 font-normal text-muted-foreground" onClick={mark} disabled={busy || !!held} aria-busy={busy || undefined} data-mark-seen>
            <BusyLabel busy={busy} label="Mark seen" align="end" />
          </Button>
        </HeldTip>
      ) : null}
    </div>
  );
}

function Failed({ onRetry, words = "Couldn't load the updates", kind = "failed" }: { onRetry: AccountPresses["onRetry"]; /** A refresh after a good read: the rows are kept under it. */ words?: string; kind?: "failed" | "stale" }) {
  const [busy, setBusy] = useState(false);
  const retry = () => {
    if (busy) return;
    setBusy(true);
    void Promise.resolve(onRetry()).finally(() => setBusy(false));
  };
  return (
    <div className="flex min-h-7 items-center gap-2 px-2" data-account={kind}>
      <span role="alert" className="min-w-0 flex-1 text-xs text-destructive">
        {words}
      </span>
      {/* Its word ends on the board's right edge, as the head's Retry and the heading's presses do, and stays there
          while the spinner joins it on its left. */}
      <Button variant="ghost" size="xs" className="-me-2 shrink-0" onClick={retry} disabled={busy} aria-busy={busy || undefined}>
        <BusyLabel busy={busy} label="Retry" align="end" />
      </Button>
    </div>
  );
}

/** The first read is out: two updates' bones. */
function Loading() {
  return (
    <Region loading label="Loading the updates" bones={() => SAMPLE.map((sample) => (sample.kind === "update" ? <Update key={sample.key} item={sample} /> : null))}>
      {null}
    </Region>
  );
}

/** One row of the Updates section. `first`: the section opens the list (no Needs you above it). */
export const AccountRow = memo(function AccountRow({ item, presses, first = false }: { item: AccountItem; presses: AccountPresses; first?: boolean }) {
  // With Hide beside them the heading holds three presses: in the narrowest pane they stand closer, so its word keeps one line.
  const headPress = cn("px-2 font-normal data-pressed:bg-transparent data-pressed:hover:bg-foreground/7", presses.onHide && "@max-[26rem]:px-1");
  switch (item.kind) {
    case "head":
      return (
        <GroupHeading
          label={presses.label ?? "Updates"}
          id="updates"
          first={first}
          atRest
          action={
            <>
              {/* One name, on or off: what the threads said and what happened to them, in their places in time. Pressed
                  is the word in the foreground, with no fill: a filled pill beside a heading reads as a badge. */}
              <Toggle size="xs" className={headPress} pressed={item.lines} onPressedChange={presses.onLines} data-thread-lines>
                Show thread lines
              </Toggle>
              {/* His own messages have the same kind of press beside it, each ruling its own thing alone (Landon:
                  "When I asked for the toggle 'Show thread lines' I meant my responses not the models"): pressed
                  while his "You …" entries are listed, which is how a board starts. */}
              {presses.onMessages ? (
                <Toggle size="xs" className={headPress} pressed={item.messages} onPressedChange={presses.onMessages} data-my-messages>
                  Show my messages
                </Toggle>
              ) : null}
              {/* The section's own way out, last in its heading: the word alone where the pane has no room for the rest. */}
              {presses.onHide ? (
                <Button variant="ghost" size="xs" className="font-normal text-muted-foreground" aria-label="Hide work log" onClick={presses.onHide} data-work-log="hide">
                  <span>
                    Hide<span className="@max-[32rem]:hidden"> work log</span>
                  </span>
                </Button>
              ) : null}
            </>
          }
        />
      );
    case "hidden":
      // Where the heading stood: the same air over it, its word on the same edge and line.
      return (
        <div className={cn("flex items-end px-2", first ? "h-7" : "h-14")} data-account="hidden">
          <Button variant="ghost" size="xs" className="-ms-2 font-normal text-muted-foreground" onClick={presses.onShow} data-work-log="show">
            Show work log
          </Button>
        </div>
      );
    case "update":
      return <Update item={item} watch={presses.watch} onPress={presses.onUpdate} aside={presses.aside?.(item)} />;
    case "said":
      return <Said item={item} presses={presses} aside={presses.aside?.(item)} />;
    case "you":
      return <You item={item} presses={presses} />;
    case "log":
      return <Log item={item} presses={presses} />;
    case "day":
      return <h4 className="flex h-7 items-end px-2 pb-1 text-xs leading-4 text-muted-foreground" data-account="day">{item.label}</h4>;
    case "more":
      return <FoldLine label={moreWords(item.count)} open={item.open} onToggle={presses.onMore} name="unseen" lead="time" />;
    case "stretch":
      return <FoldLine label={stretchWords(item.count)} open={item.open} onToggle={() => presses.onStretch?.(item.key)} name="stretch" lead="time" />;
    case "rule":
      return <Rule item={item} onMarkSeen={presses.onMarkSeen} onSummarize={presses.onSummarize} ruleRef={presses.ruleRef} held={presses.held} />;
    case "earlier":
      // Under the rule everything is seen, and may be newer than what stands above it: the fold says what it holds.
      return <FoldLine label={item.seen ? "Seen updates" : "Earlier updates"} open={item.open} onToggle={presses.onEarlier} name="earlier" lead="time" />;
    case "older":
      // A read that failed keeps the rows it brought: one red line on the sentences' edge (the rows' 8px, the time
      // column's 72px and its 8px gap), its Retry the same press, reading on from where it stopped. The line stays
      // while Retry spins on it, until an answer replaces it.
      if (item.failed)
        return (
          <div className="ms-[80px] flex min-h-7 items-center gap-2 ps-2" data-account="older" data-failed data-unseen={item.unseen || undefined}>
            <span role="alert" className="min-w-0 text-xs text-destructive">
              Couldn't load older updates
            </span>
            <Button variant="ghost" size="xs" className="shrink-0" onClick={presses.onOlder} disabled={item.busy} aria-busy={item.busy || undefined}>
              <BusyLabel busy={item.busy} label="Retry" />
            </Button>
          </div>
        );
      return (
        // Its word on the sentences' edge: the button's own 8px of padding stand where the time column's gap does.
        <Button variant="ghost" size="xs" className="ms-[80px] w-fit font-normal text-muted-foreground" onClick={presses.onOlder} disabled={item.busy} aria-busy={item.busy || undefined} data-account="older" data-unseen={item.unseen || undefined}>
          <BusyLabel busy={item.busy} label={item.unseen || item.load ? "Load older updates" : "Older"} />
        </Button>
      );
    case "loading":
      return <Loading />;
    case "failed":
      return <Failed onRetry={presses.onRetry} />;
    case "stale":
      return <Failed onRetry={presses.onRetry} words="Couldn't refresh the updates" kind="stale" />;
  }
});
