import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { visibleModels } from "@shared/catalog";
import type { ThreadType } from "@shared/domain";
import { SISTER_QUESTION_MAX, type SisterPick, type SisterSource } from "@shared/sister";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { COMPOSER_SURFACE } from "../../../chrome/ComposerBar";
import { JumpList, type JumpGroup } from "../../../chrome/JumpList";
import { ArrowUp, ChevronRight, Forward, Lock, Square, X } from "../../../chrome/icons";
import { ChoiceSelect } from "../../../components/choice-select";
import { BusyLabel, Button } from "../../../components/ui/button";
import { loadToast } from "../../../components/ui/toaster";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { WorkingMark } from "../../../components/ui/working-mark";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { useHostLabel } from "../../../lib/hostState";
import { workOpenPort } from "../../../lib/workSwitch";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { LinksOutContext } from "../../../surfaces/markdownContext";
import { Bones } from "../../../components/bones";
import { EmptyState } from "../../../surfaces/SurfaceSkeleton";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { answerParts, leadOf } from "./answer";
import { sisterBusy, sisterCalls, sisterFailureWords, useSister } from "./client";
import { dayShown, daysOf, foldsOf, isOpen, keepFolds, OPEN_NEWEST, opening, pageNow, toggled, type Day, type Folds } from "./living";
import { sisterMarkdown } from "./markdown";
import { SisterPageBlock } from "./SisterPage";
import { endTell, tellMaster, tellWaiting } from "./tell";

/**
 * The master's sister, her living page (docs/agents/sister.md "The living page"): one page that grows, each of his
 * questions a heading with her answer under it in the form that fits (words, a table, a page of the app's parts),
 * what she read under each, one line while she reads, and her own field docked at the foot with "Answers only" and
 * her model. Today's newest three answers stand open, older ones fold to a line, an earlier day to one row; the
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

const SAME = "same";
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
  return <Loaded view={state.view} masterId={masterId} environmentId={environmentId} onTold={onTold} onReturn={onReturn} onEarlier={earlier} onStartedOver={reload} />;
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

export function PageBones() {
  return (
    <Bones label="Loading the sister" fill>
      <div className="mx-auto w-full max-w-[768px] px-4 pt-12">
        <DaySection day={BONE_DAY} alone folds={BONE_FOLDS} onFolds={() => {}} onTell={() => {}} />
      </div>
    </Bones>
  );
}

/** The answer a Tell came from, per master: the page opens on it when he comes back. */
const toldFrom = new Map<string, number>();
/** A mounted page's own way to bring an answer into view. */
const shownPages = new Map<string, (id: number) => void>();

const busyState = (e: SisterExchange | undefined) => !!e && (e.state === "queued" || e.state === "reading" || e.state === "answering");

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
  onStartedOver?: () => void;
  /** The clock the days are read against: a preview's; the window's own at mount otherwise. */
  now?: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const last = view.exchanges.at(-1);
  const busy = busyState(last);
  const [mountedAt] = useState(() => Date.now());
  const now = pageNow(view.exchanges, nowGiven ?? mountedAt);
  const days = daysOf(view.exchanges, now);
  const [folds, setFoldsState] = useState<Folds>(() => foldsOf(masterId));
  const setFolds = (next: Folds) => {
    keepFolds(masterId, next);
    setFoldsState(next);
  };

  // Follow the newest words while the reader is at the foot; a reader scrolled up stays where he is, until he asks.
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.answer.length, last?.state]);
  // An older page put in front keeps what he was reading where it was.
  const firstId = view.exchanges[0]?.id;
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
  const [active, setActive] = useState<number | null>(() => view.exchanges.at(-1)?.id ?? null);
  // A jump: open the answer (and its day), then bring its heading to the top once it is drawn.
  const [jump, setJump] = useState<{ id: number; glide: boolean } | null>(null);
  const jumpTo = (id: number, glide: boolean) => {
    const e = view.exchanges.find((x) => x.id === id);
    const day = days.find((d) => d.exchanges.some((x) => x.id === id));
    if (!e || !day) return;
    pinned.current = false;
    setFolds(opening(folds, e, day.key));
    setJump({ id, glide });
  };
  useLayoutEffect(() => {
    if (!jump) return;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-exchange="${jump.id}"]`);
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView?.({ block: "start", behavior: jump.glide && !reduce ? "smooth" : "auto" });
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
      setActive(found ?? view.exchanges.at(-1)?.id ?? null);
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
  const count = view.exchanges.length;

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
        ref={scroller}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          readActive();
        }}
      >
        {count === 0 ? (
          <div className="flex h-full flex-col justify-center">
            <EmptyState title="Ask about this batch" line="Where a thread is at, what landed, what needs you. Asking starts and changes nothing." />
          </div>
        ) : (
          <div className={cn("mx-auto flex max-w-[768px] items-start gap-8", count > 1 && "@min-[1056px]/sister:max-w-[1032px]")}>
            <div className="flex min-w-0 max-w-[768px] flex-1 flex-col pt-3 pb-6">
              {/* The head holds Start over while she is not answering, and On this page where the list is not beside
                  the page: never an empty row. */}
              <div className={cn("-mx-2 h-6 items-center justify-between gap-2", !busy ? "flex" : count > 1 ? "hidden @max-[1055px]/sister:flex" : "hidden")}>
                {count > 1 ? <OnThisPage groups={groups} count={count} active={active} onJump={(id) => jumpTo(id, true)} /> : <span />}
                {busy ? null : (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={startingOver}
                    onClick={() => {
                      setStartingOver(true);
                      startOver(environmentId, masterId, () => onStartedOver?.(), () => setStartingOver(false));
                    }}
                  >
                    <BusyLabel busy={startingOver} label="Start over" align="end" />
                  </Button>
                )}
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
                  <DaySection
                    key={day.key}
                    day={day}
                    alone={days.length === 1}
                    folds={folds}
                    onFolds={setFolds}
                    onTell={tell}
                    told={told}
                  />
                ))}
              </div>
            </div>
            {count > 1 ? (
              <aside className="sticky top-0 hidden w-58 shrink-0 flex-col pt-12 pb-6 @min-[1056px]/sister:flex" style={paneHeight ? { maxHeight: paneHeight } : undefined}>
                <JumpList label="Her answers on this page" groups={groups} active={active === null ? null : String(active)} onJump={(key, how) => jumpTo(Number(key), how === "pointer")} className="min-h-0" />
              </aside>
            ) : null}
          </div>
        )}
      </div>
      <Field
        view={view}
        masterId={masterId}
        environmentId={environmentId}
        busy={busy}
        wide={count > 1}
        onAsked={() => {
          // His own question brings the foot back, wherever he had scrolled.
          pinned.current = true;
          const el = scroller.current;
          if (el) el.scrollTop = el.scrollHeight;
        }}
      />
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

/** One day of the page: today's answers, or an earlier day behind one row until he opens it. */
function DaySection({ day, alone, folds, onFolds, onTell, told = null }: { day: Day; alone: boolean; folds: Folds; onFolds: (f: Folds) => void; onTell: (e: SisterExchange) => void; told?: number | null }) {
  const shown = dayShown(day, folds);
  const n = day.exchanges.length;
  return (
    <section className="flex flex-col gap-2" aria-label={day.label}>
      {day.today ? (
        alone ? null : <p className="text-xs font-medium text-muted-foreground">{day.label}</p>
      ) : (
        <div className="-mx-2 flex">
          <Button variant="ghost" size="xs" aria-expanded={shown} onClick={() => onFolds({ ...folds, days: toggled(folds.days, day.key, !shown) })}>
            <ChevronRight className={cn("size-3", DISCLOSURE_CHEVRON, shown && "rotate-90")} />
            <span className="font-medium">{day.label}</span>
            <span className="text-muted-foreground tabular-nums">
              {n} {n === 1 ? "answer" : "answers"}
            </span>
          </Button>
        </div>
      )}
      {shown ? (
        <ol className="flex flex-col gap-2">
          {day.exchanges.map((e, i) => {
            const rank = day.today ? n - 1 - i : Number.POSITIVE_INFINITY;
            const open = isOpen(e, rank, folds);
            const foldable = rank >= OPEN_NEWEST;
            const set = (on: boolean) => onFolds({ ...folds, opened: toggled(folds.opened, e.id, on), folded: toggled(folds.folded, e.id, !on) });
            return open ? (
              <Answer key={e.id} exchange={e} told={told === e.id} onFold={foldable ? () => set(false) : undefined} onTell={onTell} />
            ) : (
              <Folded key={e.id} exchange={e} onOpen={() => set(true)} />
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

/** An answer folded to two lines: his question, and her answer in one line. A press opens it. */
function Folded({ exchange: e, onOpen }: { exchange: SisterExchange; onOpen: () => void }) {
  const line = e.state === "failed" ? "She could not answer." : e.state === "stopped" && !e.answer ? "Stopped before she answered." : e.unknown ? "Not known" : leadOf(e.answer);
  return (
    <li data-exchange={e.id} className="scroll-mt-3">
      <h3>
        <Button variant="ghost" aria-expanded={false} className="-mx-2 grid h-auto w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0 px-2 py-1.5 text-start font-normal" onClick={onOpen}>
          <span className="min-w-0 truncate text-[13px]/[20px] font-medium text-foreground">{e.question}</span>
          <span className="text-xs/5 text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</span>
          <span className="col-span-2 min-w-0 truncate text-[13px]/[20px] text-muted-foreground">{line}</span>
        </Button>
      </h3>
    </li>
  );
}

/** One open section: his question as its heading with the time on the right edge, her answer in its forms under it. */
function Answer({ exchange: e, told, onFold, onTell }: { exchange: SisterExchange; told: boolean; onFold?: () => void; onTell: (e: SisterExchange) => void }) {
  const ended = e.state === "done" || e.state === "stopped" || e.state === "failed";
  const { blocks, tell } = answerParts(e.answer, ended);
  const lastWords = blocks.findLastIndex((b) => b.kind === "words");
  return (
    <li className="flex scroll-mt-3 flex-col gap-3 py-3 first:pt-0" data-exchange={e.id}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4">
        <h3 className="min-w-0 text-[15px]/[22px] font-semibold text-pretty text-foreground">{e.question}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</span>
      </div>
      {blocks.length > 0 ? (
        <LinksOutContext.Provider value={false}>
          {blocks.map((b, i) =>
            b.kind === "words" ? (
              <AgentMarkdown key={i} text={sisterMarkdown(b.text)} streaming={e.state === "answering" && i === lastWords} />
            ) : b.kind === "page" ? (
              <SisterPageBlock key={i} page={b.page} />
            ) : (
              <p key={i} className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground">
                <WorkingMark />
                <span>Drawing the page</span>
              </p>
            ),
          )}
        </LinksOutContext.Provider>
      ) : !ended ? (
        <Reading exchange={e} />
      ) : null}
      {e.state === "stopped" && !e.answer ? <p className="text-[13px]/[20px] text-muted-foreground">Stopped before she answered.</p> : null}
      {e.state === "failed" ? (
        <p className="text-[13px]/[20px] text-destructive" role="alert">
          {e.error ?? "She could not answer."}
        </p>
      ) : null}
      {ended && (e.sources.length > 0 || e.unknown) ? <Sources exchange={e} /> : null}
      {(e.state === "done" && blocks.length > 0) || (ended && onFold) ? (
        <div className="-mx-2 flex min-w-0 items-center justify-between gap-2">
          {e.state === "done" && blocks.length > 0 ? (
            // What it will draft is on the control before the press: her order for the master, when she wrote one.
            <Button variant="ghost" size="xs" className="min-w-0 shrink" aria-label={tell ? `Tell the master: ${tell}` : undefined} onClick={() => onTell(e)}>
              <Forward />
              <span className="shrink-0">Tell the master</span>
              {tell && !told ? (
                <span className="min-w-0 truncate font-normal text-muted-foreground" data-tell aria-hidden>
                  {tell}
                </span>
              ) : null}
            </Button>
          ) : (
            <span />
          )}
          {told ? (
            <span role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-told>
              In the master's field
            </span>
          ) : null}
          {ended && onFold ? (
            <Button variant="ghost" size="xs" className="shrink-0 text-muted-foreground aria-expanded:bg-transparent hover:aria-expanded:bg-foreground/7" aria-expanded aria-label={`Fold ${e.question}`} onClick={onFold}>
              Fold
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** One quiet line where the answer will be: what her newest read is on (said to a screen reader), and the seconds (not). */
function Reading({ exchange: e }: { exchange: SisterExchange }) {
  const since = e.reading?.since ?? e.askedAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const words = e.state === "queued" ? "Waiting to start" : e.reading ? `Reading ${e.reading.name}` : "Reading";
  return (
    <p className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground">
      <WorkingMark />
      <span className="min-w-0 truncate" aria-live="polite">
        {words}
      </span>
      <span className="shrink-0 tabular-nums" aria-hidden>
        {seconds}s
      </span>
    </p>
  );
}

/** What she read, as the host recorded it: a thread opens on press, with its type's glyph. "Looked in" when she could not know. */
function Sources({ exchange: e }: { exchange: SisterExchange }) {
  const open = (s: SisterSource) => {
    if (s.kind === "thread" && !s.id.includes(":")) workOpenPort.get()?.(s.id);
  };
  return (
    <div className="flex flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground" data-sources>
      <span className="shrink-0">{e.unknown ? "Looked in" : "From"}</span>
      {e.sources.map((s, i) => (
        <span key={`${s.kind}:${s.id}`} className="inline-flex items-baseline">
          {s.kind === "thread" ? (
            <Button variant="link" size="xs" className="h-auto gap-1 p-0 text-xs text-muted-foreground hover:text-foreground" onClick={() => open(s)}>
              <TypeGlyph type={(s.type ?? null) as ThreadType | null} className="size-3 shrink-0 self-center" />
              {s.name}
            </Button>
          ) : (
            <span>{s.name}</span>
          )}
          {i < e.sources.length - 1 ? <span aria-hidden>,</span> : null}
        </span>
      ))}
      {e.unknown?.settle ? <span className="basis-full">Would settle it: {e.unknown.settle}</span> : null}
    </div>
  );
}

function Field({ view, masterId, environmentId, busy, wide, onAsked }: { view: SisterView; masterId: string; environmentId: string; busy: boolean; wide: boolean; onAsked: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A question asked while she answers waits here, and goes the moment she is done: she takes one at a time.
  const [next, setNext] = useState<string | null>(null);
  // The host said she is answering while this window thought her free: the question waits for the next push, the
  // view this one was sent under being the mark (a push makes a new view), so nothing is sent twice at one state.
  const [heldAt, setHeldAt] = useState<SisterView | null>(null);
  const host = useHostLabel(environmentId);
  // Two plain callbacks, never a try with a condition inside: the React Compiler refuses that shape.
  const ask = (question: string) => {
    setSending(true);
    setFailure(null);
    onAsked();
    void sisterCalls.open(environmentId, masterId, question).then(
      () => setSending(false),
      (err: unknown) => {
        setSending(false);
        const words = errorWords(err);
        if (sisterBusy(words)) {
          setHeldAt(view);
          setNext(question);
          return;
        }
        setFailure(sisterFailureWords(words, host));
        setText((now) => now || question);
      },
    );
  };
  useEffect(() => {
    if (busy || sending || next === null || heldAt === view) return;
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
    if (!question || sending) return;
    setText("");
    if (busy) setNext(question);
    else ask(question);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className={cn("mx-auto flex w-full max-w-[800px] shrink-0 gap-8 px-4 pt-3 pb-3", wide && "@min-[1056px]/sister:max-w-[1064px]")}>
      <div className="flex min-w-0 max-w-[768px] flex-1 flex-col gap-1">
        {failure ? (
          <p className="px-1.5 text-xs text-destructive" role="alert">
            {failure}
          </p>
        ) : null}
        {next !== null ? (
          <div className="flex min-w-0 items-center gap-2 px-1.5 text-xs text-muted-foreground" data-next>
            <span className="shrink-0">Next</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{next}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Do not ask it" onClick={() => setNext(null)}>
              <X />
            </Button>
          </div>
        ) : null}
        {/* The field's ring at the box's edge when the field holds the keyboard (`focus-field`), as Work's message
            composer draws it; a button inside keeps its own ring. */}
        <div className={cn("focus-field flex items-end gap-2 rounded-xl px-1.5 py-2 [&:focus-within:not(:has(textarea:focus))]:border-border [&:focus-within:not(:has(textarea:focus))]:shadow-none", COMPOSER_SURFACE)}>
          <textarea
            aria-label="Ask the sister"
            placeholder={busy ? "Ask next" : "Ask about this batch"}
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={SISTER_QUESTION_MAX}
            className="field-sizing-content max-h-40 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[3px] text-[14px]/[22px] outline-none placeholder:text-muted-foreground"
          />
          {busy && !text.trim() ? (
            <Button size="icon-sm" rounded aria-label="Stop" onClick={() => void sisterCalls.stop(environmentId, masterId).catch(() => {})}>
              <Square />
            </Button>
          ) : (
            <Button size="icon-sm" rounded aria-label={busy ? "Ask next" : "Ask"} disabled={!text.trim() || sending} onClick={submit}>
              <ArrowUp />
            </Button>
          )}
        </div>
        <div className="flex h-6 items-center justify-between gap-2 px-1.5 text-xs text-muted-foreground">
          <span className="flex shrink-0 items-center gap-1.5">
            <Lock className="size-3.5 shrink-0" />
            <span>Answers only</span>
          </span>
          <ModelPick view={view} masterId={masterId} environmentId={environmentId} />
        </div>
      </div>
      {wide ? <div className="hidden w-58 shrink-0 @min-[1056px]/sister:block" aria-hidden /> : null}
    </div>
  );
}

/** Her model: the model's name first, so a narrow pane keeps it; "the master's" when it follows the master. */
function ModelPick({ view, masterId, environmentId }: { view: SisterView; masterId: string; environmentId: string }) {
  const [pick, setPick] = useState<SisterPick>(view.pick);
  const models = visibleModels("claude");
  const runsOnLabel = models.find((m) => m.id === view.runsOn.model)?.label ?? view.runsOn.model;
  const value = pick.same ? SAME : pick.model;
  const options = [{ value: SAME, label: view.pick.same ? `${runsOnLabel}, the master's` : "The master's" }, ...models.map((m) => ({ value: m.id, label: m.label }))];
  return (
    <ChoiceSelect
      label="Her model"
      size="sm"
      value={value}
      options={options}
      className="h-6 min-w-0 max-w-[16rem] shrink border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none"
      onChange={(chosenValue) => {
        const was = pick;
        const chosen: SisterPick = chosenValue === SAME ? { same: true } : { same: false, model: chosenValue };
        setPick(chosen);
        void sisterCalls.model(environmentId, masterId, chosen).catch(() => setPick(was));
      }}
    />
  );
}
