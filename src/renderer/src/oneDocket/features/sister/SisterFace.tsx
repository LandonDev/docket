import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { SISTER_QUESTION_MAX } from "@shared/sister";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { COMPOSER_SURFACE } from "../../../chrome/ComposerBar";
import { JumpList, type JumpGroup } from "../../../chrome/JumpList";
import { ArrowUp, Square, X } from "../../../chrome/icons";
import { BusyLabel, Button } from "../../../components/ui/button";
import { loadToast } from "../../../components/ui/toaster";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { WorkingMark } from "../../../components/ui/working-mark";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { BOARD_LIVE, DUR } from "../../../lib/ease";
import { useHostLabel } from "../../../lib/hostState";
import { useSelectAllWithin } from "../../../hooks/useSelectAllWithin";
import { useTranscriptSelection } from "../../../hooks/useTranscriptSelection";
import { reducedMotion } from "../../../lib/motion";
import { Bones } from "../../../components/bones";
import { revealLeadFor } from "../../../surfaces/transcriptSession";
import { EmptyState } from "../../../surfaces/SurfaceSkeleton";
import { TranscriptSelectionMenu } from "../../../surfaces/TranscriptSelectionMenu";
import { sisterBusy, sisterCalls, sisterFailureWords, useSister } from "./client";
import { daysOf, fieldOf, foldsOf, keepField, keepFolds, openRule, opening, pageNow, type Day, type Folds } from "./living";
import { DaySection, type PageRows } from "./Exchange";
import { addToField, fieldPaste, fieldTaker, quoted } from "./field";
import { glideToFoot, glideToRow, gliding, PARK, stopGlide } from "./footGlide";
import { adoptSent, clearSent, dropSent, hostRowOf, newSent, pageExchanges, putSent, rowKeys, SENT_ID, sentPageOf, settleSent, stopSent, stopWanted, unstopSent, watchSent } from "./sent";
import { SisterHost } from "./MadeResource";
import { COMPACT_COMMAND, isCompactCommand } from "@shared/compactCommand";
import { COMPACTING_WORDS } from "@shared/statusWords";
import { COMPACT_WORDS } from "../../../lib/contextUsage";
import { compactHer, SisterOptions } from "./SisterOptions";
import { isLive } from "./WorkHistory";
import { endTell, tellMaster, tellWaiting } from "./tell";

/**
 * The master's sister, her living page (docs/agents/sister.md "The living page"): one page that grows, each of his
 * questions a heading with her answer under it in the form that fits (words, a table, a page of the app's parts),
 * each read of hers kept as a row while she works and folded to one line when she ends (WorkHistory.tsx), and her
 * own field docked at the foot with "Answers only" and her model. Today's newest three answers stand open, older ones fold to a line, an earlier day to one row; the
 * questions are a list beside the page on a wide pane and behind "On this page" on a narrow one. She starts and
 * changes nothing; Tell the master drafts an instruction in the master's field for him to send. Her words draw no
 * link out of the app: only a thread's link is a link (`LinksOutContext` off, and `sisterMarkdown` before it).
 */
export type SisterFaceProps = {
  masterId: string;
  environmentId: string;
  /** Her answer is drafted in the master's field: show the master's field and focus it. */
  onTold?: () => void;
  /** He sent what Tell the master drafted: bring her page back, on the answer it came from. */
  onReturn?: () => void;
};

const errorWords = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Start over: her session goes to the archive on the host, and a toast offers Undo, the one way back to her answers
 * (no list holds an archived sister). `done` loads the face again; `settled` ends the button's wait.
 */
function startOver(environmentId: string, masterId: string, done: () => void, settled: () => void): void {
  void loadToast().then((toast) =>
    sisterCalls.startOver(environmentId, masterId).then(
      () => {
        settled();
        done();
        toast("Started over", {
          action: {
            label: "Undo",
            onClick: () => void sisterCalls.restore(environmentId, masterId).then(done, (err: unknown) => toast.error(errorWords(err))),
          },
        });
      },
      () => {
        settled();
        toast.error("Could not start over");
      },
    ),
  );
}

export default SisterFace;

export function SisterFace({ masterId, environmentId, onTold, onReturn }: SisterFaceProps) {
  const { state, reload, earlier } = useSister(masterId, environmentId);
  const host = useHostLabel(environmentId);
  if (state.phase === "loading") return <PageBones />;
  if (state.phase === "failed")
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center">
        <EmptyState title="The sister could not load" line={sisterFailureWords(state.error, host)} action={{ label: "Try again", onClick: reload }} />
      </div>
    );
  return <SisterHost value={environmentId}><Loaded view={state.view} masterId={masterId} environmentId={environmentId} onTold={onTold} onReturn={onReturn} onEarlier={earlier} onStartedOver={reload} /></SisterHost>;
}

/** Her page's bones, from her page's own parts on sample words: two folded answers over one open one. */
const BONE_AT = new Date(2026, 0, 1, 12).getTime();
const boneExchange = (id: number, question: string, answer: string): SisterExchange => ({
  id, question, askedAt: BONE_AT, answer, state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null,
});
const BONE_DAY: Day = {
  key: "bones",
  label: "Today",
  today: true,
  exchanges: [
    boneExchange(1, "Where is the second thread at?", "It is on review, round two."),
    boneExchange(2, "What did we decide about the title?", "The serif face, set on Monday."),
    boneExchange(3, "Which threads are left?", "Three are left, and one waits on you.\n\nThe first finishes about three o'clock, the second after its review, and the third once you pick."),
    boneExchange(4, "What landed this morning?", "Two threads landed and nothing failed."),
    boneExchange(5, "What needs me now?", "One pick: the cover photo."),
  ],
};
const BONE_FOLDS: Folds = { opened: new Set([3]), folded: new Set([1, 2, 4, 5]), days: new Set() };
const BONE_ROWS: PageRows = { rule: { open: new Set(), since: 0 }, keyOf: (e) => String(e.id), land: false };

export function PageBones() {
  return (
    <Bones label="Loading the sister" fill>
      <div className="mx-auto w-full max-w-[768px] px-4 pt-12">
        <DaySection day={BONE_DAY} alone folds={BONE_FOLDS} rows={BONE_ROWS} onFolds={() => {}} onTell={() => {}} />
      </div>
    </Bones>
  );
}

/** How long after his press the page's growth is his own: a fold's or a glide's whole motion, with room. */
const OWN_GROWTH_MS = 1000;
/**
 * What his question keeps over it when it rides to the pane's top: the page's foot (24px) and the 12px a jump leaves
 * over a heading, so the row's own 16px sets his words 28px under the pane's edge.
 */
const RUNWAY_INSET_PX = 36;

/** The answer a Tell came from, per master: the page opens on it when he comes back. */
const toldFrom = new Map<string, number>();
/** A mounted page's own way to bring an answer into view. */
const shownPages = new Map<string, (id: number) => void>();

const busyState = (e: SisterExchange | undefined) => !!e && isLive(e);

/** The face over a view as the host gave it: what the preview draws, and the loaded face. */
export function Loaded({
  view,
  masterId,
  environmentId,
  onTold,
  onReturn,
  onEarlier,
  onStartedOver,
  now: nowGiven,
}: {
  view: SisterView;
  masterId: string;
  environmentId: string;
  onTold?: () => void;
  onReturn?: () => void;
  /** Ask the host for the page before the oldest shown, and put it in front. */
  onEarlier?: () => Promise<void>;
  /** Read her page from the host again: after Start over and its Undo. */
  onStartedOver?: () => void;
  /** The clock the days are read against: a preview's; the window's own at mount otherwise. */
  now?: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Her page reads as a thread's transcript does (docs/agents/sister.md "Select, copy and the menu"): its words can
  // be selected and copied, ⌘A selects the page and nothing beside it, and words selected in one settled answer can
  // be added to her field as a quote, by the transcript's own control.
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  useSelectAllWithin(pane);
  const { selection, dismissSelection } = useTranscriptSelection(pane, !view.refusal);
  const host = useHostLabel(environmentId);

  // His question from the press (sent.ts): on the page in the same frame, and the host's row takes its place over,
  // key and clock kept, in the pass that first sees it, so no frame holds both.
  const sentPage = useSyncExternalStore(watchSent, () => sentPageOf(masterId));
  const { sent } = sentPage;
  const takenId = sent ? hostRowOf(view.exchanges, sent)?.id : undefined;
  useEffect(() => {
    if (sent && takenId !== undefined) adoptSent(masterId, sent.key, takenId);
  }, [masterId, sent, takenId]);
  const exchanges = pageExchanges(view.exchanges, sentPage);
  const keyOf = rowKeys(view.exchanges, sentPage);
  const count = exchanges.length;
  const last = exchanges.at(-1);
  const busy = busyState(last);
  // She compacts: at work as while she answers, so a question waits as Next, Stop ends it and Start over waits.
  const atWork = busy || !!view.meter?.compacting;
  const [mountedAt] = useState(() => Date.now());
  const now = pageNow(exchanges, nowGiven ?? mountedAt);
  const days = daysOf(exchanges, now);
  const [folds, setFoldsState] = useState<Folds>(() => foldsOf(masterId));
  const setFolds = (next: Folds) => {
    keepFolds(masterId, next);
    setFoldsState(next);
  };
  // Which answers stand open by rule is read when a page is drawn, never as one arrives (living.ts `openRule`). A page
  // read again whole (Start over, its Undo) is drawn again; one more answer at its end is an arrival.
  const newest = view.exchanges.at(-1)?.id ?? 0;
  const [rule, setRule] = useState(() => openRule(view.exchanges, now));
  const [read, setRead] = useState({ count: view.exchanges.length, newest });
  if (read.count !== view.exchanges.length || read.newest !== newest) {
    setRead({ count: view.exchanges.length, newest });
    // She answers one question at a time: more than one new answer in a pass is a page read again (a kept page
    // replaced by the host's own), like a page emptied, filled from nothing, or gone back.
    const arrived = view.exchanges.filter((e) => e.id > read.newest).length;
    const emptied = view.exchanges.length === 0;
    const filled = read.count === 0 && view.exchanges.length > 1;
    if (emptied || filled || arrived > 1 || newest < read.newest) setRule(openRule(view.exchanges, now));
  }
  // Rows of the first draw stand still; a row that mounts after it arrives, and lands.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setDrawn(true), []);

  // Follow the newest words while the reader is at the foot; a reader scrolled up stays where he is, until he asks.
  // The page opens at its foot; once it has stood a beat it follows by a glide (footGlide.ts), which his hand ends.
  // His question rides to the pane's top when he sends it: its row is as tall as the pane (the runway), so the foot
  // of the page is his question at the top with room under it. Her reads land under it, and the page follows them
  // if they outgrow the pane; when her words begin her reads fold away (WorkHistory.tsx) and the answer stands under
  // his question, growing down with nothing he reads moving.
  const [parked, setParked] = useState<string | null>(null);
  // Once that section has settled the room it did not use closes over `--dur-base` (the runway retires, as the
  // transcript's does), at once under reduced motion; then the page is no longer parked.
  const [retiring, setRetiring] = useState(false);
  useEffect(() => {
    if (!retiring) return;
    const timer = setTimeout(() => {
      setRetiring(false);
      setParked(null);
    }, DUR.base * 1000 + BOARD_LIVE.settleMs);
    return () => clearTimeout(timer);
  }, [retiring]);
  /** The question he sent from this page is its last row: the page is parked on it. */
  const parkedLast = parked !== null && !!last && keyOf(last) === parked;
  const pinned = useRef(true);
  /** The question that has ridden to the pane's top: the park is one glide a send. */
  const rode = useRef<string | null>(null);
  /** The question the page has come back to as her words began: once a question. */
  const returned = useRef<string | null>(null);
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    openedAt.current = performance.now();
  }, []);
  // An effect event: it reads the page as it stands when growth comes, from the effect below and the observer alike.
  const follow = useEffectEvent(() => {
    const el = scroller.current;
    if (!el || !pinned.current) return;
    // Her words are landing under the question he just sent: he reads them from their first line. The page comes
    // back to his question once (her reads may have carried it past), and what runs past the pane's foot waits
    // for his own scroll.
    if (last && last.answer && parkedLast) {
      if (returned.current === parked) return;
      returned.current = parked;
      const row = el.querySelector<HTMLElement>(`[data-exchange="${last.id}"]`);
      if (row) glideToRow(el, row);
      // The page stands on his question now, not on its foot: it follows nothing more until he is at the foot again.
      pinned.current = false;
      return;
    }
    if (performance.now() - openedAt.current < BOARD_LIVE.openMs) el.scrollTop = el.scrollHeight;
    // The pass of his send is the park (the prompt to the top, on the drawer's curve); every other is a scroll glide.
    else if (parked !== null && rode.current !== parked) glideToFoot(el, PARK);
    else glideToFoot(el);
    rode.current = parked;
  });
  useLayoutEffect(() => follow(), [last?.id, last?.answer.length, last?.state, last?.steps?.length, last?.stepsBefore, last?.endedAt, parked]);
  // The page grows after that pass too (a table gliding to a new row's height, her history folding): while pinned it
  // follows. Growth his own press made (a line he opened, an older answer, a day) is his to read from where he
  // pressed: it grows down under his eye, and the page stops following until he is at the foot again.
  const content = useRef<HTMLDivElement>(null);
  const pressedAt = useRef(-Infinity);
  // His hand on the page ends a glide at once. Only a press on what opens or folds (a disclosure, `aria-expanded`)
  // makes the growth his: a drag, a key back to the foot or a click in her words is no growth of his.
  const pressed = (e: { target: EventTarget }) => {
    if (scroller.current) stopGlide(scroller.current);
    if (e.target instanceof Element && e.target.closest("[aria-expanded]")) pressedAt.current = performance.now();
  };
  const empty = count === 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    const box = content.current;
    if (!el || !box || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (performance.now() - pressedAt.current < OWN_GROWTH_MS) pinned.current = false;
      else follow();
    });
    ro.observe(box);
    return () => {
      ro.disconnect();
      stopGlide(el);
    };
  }, [empty]);
  // An older page put in front keeps what he was reading where it was.
  const firstId = exchanges[0]?.id;
  const heightBefore = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current !== null) el.scrollTop += el.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [firstId]);
  // An answer on screen is seen: the host keeps the mark so the Sister tab's dot clears on every computer.
  const newestDone = [...view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  useEffect(() => {
    if (newestDone > view.seenTo) void sisterCalls.seen(environmentId, masterId, newestDone).catch(() => {});
  }, [newestDone, view.seenTo, environmentId, masterId]);

  // The answer being read (the list's mark): the last whose heading is above the scroller's top third.
  const [active, setActive] = useState<number | null>(() => exchanges.at(-1)?.id ?? null);
  // The list's mark follows his question through the takeover: the row it marked is the host's row now.
  if (active === SENT_ID && takenId !== undefined) setActive(takenId);
  // A jump: open the answer (and its day), then bring its heading to the top once it is drawn.
  const [jump, setJump] = useState<{ id: number; glide: boolean } | null>(null);
  const jumpTo = (id: number, glide: boolean) => {
    const e = exchanges.find((x) => x.id === id);
    const day = days.find((d) => d.exchanges.some((x) => x.id === id));
    if (!e || !day) return;
    pinned.current = false;
    if (scroller.current) stopGlide(scroller.current);
    setFolds(opening(folds, e, day.key));
    setJump({ id, glide });
  };
  useLayoutEffect(() => {
    if (!jump) return;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-exchange="${jump.id}"]`);
    el?.scrollIntoView?.({ block: "start", behavior: jump.glide && !reducedMotion() ? "smooth" : "auto" });
    setActive(jump.id);
    setJump(null);
  }, [jump]);
  // Back from the master's field: a page mounted again opens on the answer he told it; one still on screen brings it
  // into view when the told words are sent. Once, at mount, with the page as it stands then (an effect event, so the
  // compiler keeps the component: no rule is silenced).
  const openOnTold = useEffectEvent(() => {
    const from = toldFrom.get(masterId);
    if (from === undefined) return;
    toldFrom.delete(masterId);
    jumpTo(from, false);
  });
  useEffect(() => openOnTold(), []);
  useEffect(() => {
    shownPages.set(masterId, (id) => jumpTo(id, true));
    return () => void shownPages.delete(masterId);
  });

  const frame = useRef(0);
  const readActive = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const line = el.getBoundingClientRect().top + el.clientHeight / 3;
      let found: number | null = null;
      for (const row of el.querySelectorAll<HTMLElement>("[data-exchange]")) {
        if (row.getBoundingClientRect().top <= line) found = Number(row.dataset.exchange);
        else break;
      }
      setActive(found ?? exchanges.at(-1)?.id ?? null);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // The answer whose draft waits in the master's field: its quiet line says so until he sends it.
  const [told, setTold] = useState<number | null>(null);
  // With no page to bring back, the wait ends with the face; a page that binds onReturn keeps it for the hour, since a
  // narrow pane takes her face away while he types to the master.
  const hasPage = !!onReturn;
  useEffect(() => () => void (!hasPage && tellWaiting(masterId) && endTell(masterId)), [hasPage, masterId]);
  const tell = (e: SisterExchange) => {
    toldFrom.set(masterId, e.id);
    setTold(e.id);
    // The quiet line goes when the wait ends, however it ends; only its own end clears it, not a later Tell's.
    const clear = () => setTold((now) => (now === e.id ? null : now));
    tellMaster(
      masterId,
      e,
      () => {
        clear();
        onReturn?.();
        const shown = shownPages.get(masterId);
        if (shown) {
          toldFrom.delete(masterId);
          shown(e.id);
        }
      },
      clear,
    );
    onTold?.();
  };

  // His question, sent: on the page now, at work, and riding to the pane's top; the host answers when it answers.
  // `held`: the host said she is answering while this window thought her free, so the question waits as Next; a
  // question sent again from the page (`again`: the row it keeps) has no Next to wait in, and stays on the page
  // with the host's words.
  const ask = (question: string, held?: () => void, again?: string) => {
    const mine = newSent(question, view.exchanges.at(-1)?.id ?? 0, Date.now(), again);
    putSent(masterId, mine);
    setRetiring(false);
    setParked(mine.key);
    pinned.current = true;
    void sisterCalls.open(environmentId, masterId, question).then(
      () => {
        settleSent(masterId, mine.key, (now) => ({ ...now, accepted: true }));
        // He pressed Stop while it was on its way: the host has her at work now, and is told.
        if (stopWanted(masterId, mine.key)) tellStop(mine.key);
      },
      (err: unknown) => {
        const words = errorWords(err);
        // He stopped it on its way and it did not go: it stays as the stopped row it is, and never waits to be asked later.
        if (stopWanted(masterId, mine.key)) return settleSent(masterId, mine.key, (now) => ({ ...now, failed: sisterFailureWords(words, host) }));
        if (!held || !sisterBusy(words)) return settleSent(masterId, mine.key, (now) => ({ ...now, failed: sisterFailureWords(words, host) }));
        settleSent(masterId, mine.key, () => null);
        held();
      },
    );
  };
  // Stop, from the press: before the host has her at work the row reads stopped at once and the host is told the
  // moment it takes the question (`ask`); after, the host is told now. If the host cannot be told, the row says
  // what the host says again.
  const tellStop = (key?: string) => void sisterCalls.stop(environmentId, masterId).catch(() => key && unstopSent(masterId, key));
  const stop = () => {
    const key = sentPageOf(masterId).sent?.key;
    const state = stopSent(masterId);
    if (state !== "on-its-way") tellStop(state === "taken" ? key : undefined);
  };
  // The list beside the page is as tall as the pane's scroller, never the window.
  const [paneHeight, setPaneHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setPaneHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [startingOver, setStartingOver] = useState(false);
  const groups = jumpGroups(days);
  // The runway is the parked row's alone, and only with a page over it to ride past.
  const runway = parkedLast && paneHeight && count > 1 ? { px: paneHeight - RUNWAY_INSET_PX, retiring } : undefined;
  const retire = () => {
    if (retiring) return;
    // With no runway drawn (the page's one question, or no pane measured) there is nothing to close.
    if (!runway || reducedMotion()) setParked(null);
    else setRetiring(true);
  };
  const rows: PageRows = {
    rule,
    keyOf,
    land: drawn,
    leadMs: revealLeadFor(environmentId),
    onRetry: sent?.failed != null ? () => ask(sent.question, undefined, sent.key) : undefined,
    onDrop: sent?.failed != null ? () => dropSent(masterId) : undefined,
    onSettled: retire,
    parked: parkedLast && parked !== null ? parked : undefined,
    runway,
  };

  // A master she may not answer for, with nothing asked yet: one state that says why, with no invitation and no field.
  if (view.refusal && count === 0)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" data-sister-face>
        <EmptyState title="No sister here" line={view.refusal} />
      </div>
    );
  return (
    <div className="@container/sister flex min-h-0 min-w-0 flex-1 flex-col" data-sister-face>
      <div
        ref={(el) => {
          scroller.current = el;
          setPane(el);
        }}
        // While the page is parked on his question the browser's own scroll anchoring is off: her words are redrawn
        // as they land, and an anchor that moves with them would carry his question off the pane's top.
        // `select-text`: the window's body takes no selection, and a transcript's words do (index.css `.agent-transcript`).
        className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 select-text", parkedLast && "[overflow-anchor:none]")}
        onPointerDownCapture={pressed}
        onKeyDownCapture={pressed}
        onWheel={(e) => stopGlide(e.currentTarget)}
        onTouchStart={(e) => stopGlide(e.currentTarget)}
        onScroll={(e) => {
          const el = e.currentTarget;
          // A glide's own steps are not his: only his scrolling takes the page off its foot.
          if (!gliding(el)) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          readActive();
        }}
      >
        {count === 0 ? (
          <div className="flex h-full flex-col justify-center">
            <EmptyState title="Ask about this batch" line="Where a thread is at, what landed, what needs you. Asking starts and changes nothing." />
          </div>
        ) : (
          <div ref={content} className={cn("mx-auto flex max-w-[768px] items-start gap-8", count > 1 && "@min-[1056px]/sister:max-w-[1032px]")}>
            <div className="flex min-w-0 max-w-[768px] flex-1 flex-col pt-3 pb-6">
              {/* The head holds On this page where the list is not beside the page, and Start over: kept in its
                  place while she answers or compacts, unseen, so the page never drops when she ends. */}
              <div className="-mx-2 flex h-6 items-center justify-between gap-2">
                {count > 1 ? <OnThisPage groups={groups} count={count} active={active} onJump={(id) => jumpTo(id, true)} /> : <span />}
                <Button
                  variant="ghost"
                  size="xs"
                  className={atWork ? "invisible" : undefined}
                  aria-hidden={atWork || undefined}
                  inert={atWork}
                  disabled={startingOver}
                  onClick={() => {
                    setStartingOver(true);
                    startOver(
                      environmentId,
                      masterId,
                      () => {
                        clearSent(masterId);
                        onStartedOver?.();
                      },
                      () => setStartingOver(false),
                    );
                  }}
                >
                  <BusyLabel busy={startingOver} label="Start over" align="end" />
                </Button>
              </div>
              {view.more && onEarlier ? (
                <div className="-mx-2 mt-2 flex">
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-muted-foreground"
                    disabled={loadingEarlier}
                    onClick={() => {
                      heightBefore.current = scroller.current?.scrollHeight ?? null;
                      pinned.current = false;
                      setLoadingEarlier(true);
                      void onEarlier().finally(() => setLoadingEarlier(false));
                    }}
                  >
                    <BusyLabel busy={loadingEarlier} label="Earlier answers" align="start" />
                  </Button>
                </div>
              ) : null}
              <div className="mt-4 flex flex-col gap-6">
                {days.map((day) => (
                  <DaySection key={day.key} day={day} alone={days.length === 1} folds={folds} rows={rows} onFolds={setFolds} onTell={tell} told={told} />
                ))}
              </div>
            </div>
            {count > 1 ? (
              <aside className="sticky top-0 hidden w-58 shrink-0 flex-col pt-12 pb-6 select-none @min-[1056px]/sister:flex" style={paneHeight ? { maxHeight: paneHeight } : undefined}>
                <JumpList label="Her answers on this page" groups={groups} active={active === null ? null : String(active)} onJump={(key, how) => jumpTo(Number(key), how === "pointer")} className="min-h-0" />
              </aside>
            ) : null}
          </div>
        )}
        {view.refusal ? null : <TranscriptSelectionMenu selection={selection} onAddToChat={(text) => void addToField(masterId, text)} onDismiss={dismissSelection} />}
      </div>
      {/* A question that did not go, or one he stopped that the host has yet to answer for, holds the next behind it. */}
      <Field key={masterId} view={view} masterId={masterId} environmentId={environmentId} busy={atWork} holding={!!sent && (sent.stopped ? sent.failed === null : sent.failed !== null)} wide={count > 1} onAsk={ask} onStop={stop} />
    </div>
  );
}

/** His questions by day, for the list beside the page and the one behind "On this page"; her live one wears the working mark. */
function jumpGroups(days: Day[]): JumpGroup[] {
  return days.map((day) => ({
    label: days.length > 1 ? day.label : null,
    items: day.exchanges.map((e) => ({
      key: String(e.id),
      label: e.question,
      name: e.question,
      trailing: busyState(e) ? <WorkingMark /> : clockTime(e.askedAt),
    })),
  }));
}

/** A narrow pane's way to the list of questions: one quiet row at the page's head. */
function OnThisPage({ groups, count, active, onJump }: { groups: JumpGroup[]; count: number; active: number | null; onJump: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="@min-[1056px]/sister:invisible">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="xs" />}>
          <span>On this page</span>
          <span className="text-muted-foreground tabular-nums">{count} answers</span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-1">
          <JumpList
            label="Her answers on this page"
            groups={groups}
            active={active === null ? null : String(active)}
            onJump={(key) => {
              setOpen(false);
              onJump(Number(key));
            }}
            className="max-h-80"
          />
        </PopoverContent>
      </Popover>
    </span>
  );
}

function Field({
  view,
  masterId,
  environmentId,
  busy,
  holding,
  wide,
  onAsk,
  onStop,
}: {
  view: SisterView;
  masterId: string;
  environmentId: string;
  /** She is at work, his question still on its way counted. */
  busy: boolean;
  /** His last question did not go and stands on the page (or he stopped it and the host has yet to answer for it):
   *  a new question waits as Next behind it, so no question of his is replaced unseen. */
  holding: boolean;
  wide: boolean;
  onAsk: (question: string, held: () => void) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState(() => fieldOf(masterId).text);
  // A question asked while she answers waits here, and goes the moment she is done: she takes one at a time.
  const [next, setNext] = useState<string | null>(() => fieldOf(masterId).next);
  useEffect(() => keepField(masterId, { text, next }), [masterId, text, next]);
  // The host said she is answering while this window thought her free: the question waits for the next push, the
  // view this one was sent under being the mark (a push makes a new view), so nothing is sent twice at one state.
  const [heldAt, setHeldAt] = useState<SisterView | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Words he selected in an answer ("Add to chat") land here as a quote, after what he had typed (field.ts).
  useEffect(
    () =>
      fieldTaker(masterId, (words) => {
        setText(quoted(fieldRef.current?.value ?? "", words));
        fieldRef.current?.focus();
      }),
    [masterId],
  );
  const host = useHostLabel(environmentId);
  const ask = (question: string) =>
    onAsk(question, () => {
      setHeldAt(view);
      setNext(question);
    });
  useEffect(() => {
    // A compact queued for this answer's end goes first: her answer's end and her compacting reach the window as two
    // pushes, and a question sent between them would only be refused as busy and come back.
    if (busy || holding || next === null || heldAt === view || view.meter?.compact === "queued") return;
    const question = next;
    setNext(null);
    ask(question);
  });
  if (view.refusal)
    return (
      <div className="shrink-0 px-4 pt-3 pb-3">
        <p className="mx-auto max-w-[768px] text-xs text-muted-foreground">{view.refusal}</p>
      </div>
    );
  const submit = () => {
    const question = text.trim();
    if (!question) return;
    // /compact is the command, as in a thread's field: it compacts her now, or once her answer ends, and is no question.
    if (isCompactCommand(question)) {
      // What cannot compact says why in his words and asks no host: a computer older than her Compact, and words
      // after the command (hers carries none), which stay in the field for him to take out.
      const why = !view.meter ? `Update Docket on ${host ?? "the master's computer"} to compact her.` : question !== COMPACT_COMMAND ? "Her Compact takes no instructions." : null;
      if (why) return void loadToast().then((toast) => toast.error("She did not compact", { description: why }));
      setText("");
      return void compactHer(sisterCalls.compact, environmentId, masterId).catch(() => {});
    }
    setText("");
    if (busy || holding) setNext(question);
    else ask(question);
  };
  // The button says what Enter does: with /compact in the field, the Compact her meter offers, in its words.
  // One that already runs or waits is that one (a press adds none): the button says so.
  const sendName = !isCompactCommand(text.trim())
    ? busy || holding
      ? "Ask next"
      : "Ask"
    : view.meter?.compacting
      ? COMPACTING_WORDS
      : COMPACT_WORDS[view.meter?.compact ?? "now"].label;
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className={cn("mx-auto flex w-full max-w-[800px] shrink-0 gap-8 px-4 pt-3 pb-3", wide && "@min-[1056px]/sister:max-w-[1064px]")}>
      <div className="flex min-w-0 max-w-[768px] flex-1 flex-col gap-1">
        {next !== null ? (
          <div className="flex min-w-0 items-center gap-2 px-1.5 text-xs text-muted-foreground" data-next>
            <span className="shrink-0">Next</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{next}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Do not ask it" onClick={() => setNext(null)}>
              <X />
            </Button>
          </div>
        ) : null}
        {/* The box and the master's row under it, 4px apart (ComposerBar's own margin). */}
        <div className="flex min-w-0 flex-col">
          {/* The field's ring at the box's edge when the field holds the keyboard (`focus-field`), as Work's message
              composer draws it; a button inside keeps its own ring. */}
          <div className={cn("focus-field flex items-end gap-2 rounded-xl px-1.5 py-2 [&:focus-within:not(:has(textarea:focus))]:border-border [&:focus-within:not(:has(textarea:focus))]:shadow-none", COMPOSER_SURFACE)}>
            <textarea
              ref={fieldRef}
              aria-label="Ask the sister"
              placeholder={busy || holding ? "Ask next" : "Ask about this batch"}
              value={text}
              rows={1}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={fieldPaste}
              maxLength={SISTER_QUESTION_MAX}
              className="field-sizing-content max-h-40 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[3px] text-[14px]/[22px] outline-none placeholder:text-muted-foreground"
            />
            {busy && !text.trim() ? (
              <Button size="icon-sm" rounded aria-label="Stop" onClick={onStop}>
                <Square />
              </Button>
            ) : (
              <Button size="icon-sm" rounded aria-label={sendName} disabled={!text.trim()} onClick={submit}>
                <ArrowUp />
              </Button>
            )}
          </div>
          <SisterOptions view={view} masterId={masterId} environmentId={environmentId} call={sisterCalls.model} compact={sisterCalls.compact} busy={busy} finalFocus={fieldRef} onClose={() => fieldRef.current?.focus()} />
        </div>
      </div>
      {wide ? <div className="hidden w-58 shrink-0 @min-[1056px]/sister:block" aria-hidden /> : null}
    </div>
  );
}
