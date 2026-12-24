import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import type { JudgeTask } from "@shared/contract-modelTests";
import { judgmentComplete, type JudgmentInput } from "@shared/modelTests";
import { ArrowLeft, ListView, Maximize2 } from "../../../chrome/icons";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Region } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Textarea } from "../../../components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { cn } from "../../../lib/cn";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { FilesView } from "./Files";
import { clear, judgmentOf, keyMove, markOf, openPage, openPart, ordinal, partsOf, rank, step, unusable, type KeyMove, type Part } from "./judgeKeys";
import { LargePages } from "./Large";
import { JudgedPage, PagePicker } from "./Page";
import { LetterTile, ModelName, RankMark, markWords, minutesWords, tokenWords } from "./parts";
import { RecordDialog } from "./Record";
import { ResultView } from "./ResultView";
import { changeJudgment, readAgain, reveal, useJudged, useJudgeProblem, useUnread, type JudgeProblem, type JudgeRow } from "./store";

/**
 * The judging table (his pick, look A): every test that waits is a row and
 * every hidden result a cell. He walks the grid with the arrow keys, the
 * result under the cursor fills the pane beside it, and a number key ranks
 * it. A judgement is kept at each press, so he can leave a test part done.
 *
 * Blind: until he presses Reveal on a test, nothing on this screen or in its
 * DOM names a model, a time or a token count. The host never sends them
 * (`tests.judge.get`), and this view reads nothing else.
 */

export type JudgeProps = {
  rows: readonly JudgeRow[];
  /** The line under a test's name: its kind and its workspace. */
  where: (row: JudgeRow) => string;
  /** Revealed tests: the pane opens on who made what. */
  judged?: boolean;
  /** He pressed Reveal: the test stays in front of him until Next test. */
  onRevealed?: (row: JudgeRow) => void;
  /** He pressed Next test on a test he revealed here: it leaves the list. */
  onDone?: (row: JudgeRow) => void;
  /** Where the cursor starts, whether the pane is open on a phone, and (a preview's moment) that letter's record open. */
  initial?: { taskId: string; letter: string; open?: boolean; record?: boolean; part?: Part; large?: boolean };
};

const keyOf = (row: Pick<JudgeRow, "runId" | "taskId">) => `${row.runId}/${row.taskId}`;
type Change = (now: JudgmentInput) => JudgmentInput;

/** The table's keys in one sentence, for Reveal's tip: the number keys reach the ninth result at most. */
export const keysWords = (letters: number): string =>
  `Arrows move, 1–${Math.min(9, letters)} rank, X marks unusable, Backspace clears, R writes the reason, Enter reveals.`;
/** A test's name, then a column per letter; the cells keep their size at every width. */
const GRID = "grid grid-cols-[minmax(0,1fr)_repeat(var(--letters),2.5rem)] items-center gap-x-1 max-sm:grid-cols-[minmax(7rem,1fr)_repeat(var(--letters),minmax(1.25rem,2.25rem))] max-sm:gap-x-0";

export function Judge({ rows, where, judged = false, onRevealed, onDone, initial }: JudgeProps) {
  const read = useJudged(rows);
  const [at, setAt] = useState<{ key: string; letter: string } | null>(() => {
    const row = initial && rows.find((r) => r.taskId === initial.taskId);
    return row ? { key: keyOf(row), letter: initial.letter } : null;
  });
  const [open, setOpen] = useState(!!initial?.open);
  /** Revealed tests he chose to judge again while the page stands: the pane shows his ranks, no longer blind. */
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());
  const grid = useRef<HTMLDivElement>(null);
  const reason = useRef<HTMLTextAreaElement>(null);
  const width = Math.max(1, ...rows.map((row) => row.letters?.length ?? 0));
  const index = Math.max(0, rows.findIndex((row) => keyOf(row) === at?.key));
  const row = rows[index];
  const letters = row?.letters ?? [];
  const letter = at && letters.includes(at.letter) ? at.letter : (letters[0] ?? "");
  const task = row ? read(row) : undefined;

  const moveTo = (to: number, l?: string) => {
    const next = rows[to];
    if (!next) return;
    const ls = next.letters ?? [];
    setAt({ key: keyOf(next), letter: l && ls.includes(l) ? l : (ls[Math.min(ls.indexOf(letter), ls.length - 1)] ?? ls[0] ?? "") });
  };

  // Keyboard focus rides the cell under the cursor while it is inside the table.
  useLayoutEffect(() => {
    if (!grid.current?.contains(document.activeElement)) return;
    grid.current.querySelector<HTMLElement>("[data-at]")?.focus({ preventScroll: true });
    grid.current.querySelector<HTMLElement>("[data-at]")?.scrollIntoView?.({ block: "nearest" });
  }, [index, letter]);

  const saved = judgmentOf(task?.judgment);
  /** His reason as typed and not yet kept: a rank pressed meanwhile carries it. */
  const draftRef = useRef<string | null>(null);
  /** One press: a change to the judgement as the store holds it now, so two fast presses both count. A save that fails is said in the pane. */
  const mark = (change: Change) => {
    if (row && task) void changeJudgment(row.runId, row.taskId, (j) => ({ ...change(j), reason: draftRef.current ?? j.reason }));
  };
  const problem = useJudgeProblem(row);
  const unread = useUnread(row);

  const show = () => {
    if (!row) return;
    onRevealed?.(row);
    void reveal(row.runId, row.taskId);
  };

  function onKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || !row) return;
    const move = keyMove(event, letters.length);
    if (!move) return;
    if ("move" in move) {
      if (move.move === "test") moveTo(step(index, move.by, rows.length));
      else setAt({ key: keyOf(row), letter: letters[step(letters.indexOf(letter), move.by, letters.length)] ?? letter });
    } else if (!task || (task.revealed && !again.has(keyOf(row)))) return;
    else if ("rank" in move) mark((j) => rank(j, letter, move.rank));
    else if ("unusable" in move) mark((j) => unusable(j, letter));
    else if ("clear" in move) mark((j) => clear(j, letter));
    else if ("reason" in move) reason.current?.focus();
    else if ("reveal" in move && judgmentComplete(saved, letters)) show();
    else return;
    event.preventDefault();
  }

  return (
    <div className="flex min-h-0 flex-1 max-lg:flex-col">
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 pt-2 pb-4 max-sm:px-2", open ? "max-lg:hidden" : null)}>
        <div
          ref={grid}
          role="grid"
          aria-label={judged ? "Judged tests" : "Tests to judge"}
          aria-rowcount={rows.length + 1}
          aria-keyshortcuts={`ArrowLeft ArrowRight ArrowUp ArrowDown ${Array.from({ length: Math.min(9, width) }, (_, i) => i + 1).join(" ")} X Backspace R Enter`}
          onKeyDown={onKey}
          style={{ "--letters": width } as CSSProperties}
          className="flex flex-col"
        >
          <div role="row" className={cn(GRID, "h-8 px-2 text-xs font-medium text-muted-foreground")}>
            <span role="columnheader">Test</span>
            {Array.from({ length: width }, (_, i) => (
              <span role="columnheader" key={i} className="text-center">
                {String.fromCharCode(65 + i)}
              </span>
            ))}
          </div>
          {rows.map((r, i) => {
            const t = read(r);
            const j = judgmentOf(t?.judgment);
            const here = i === index;
            return (
              <div
                role="row"
                key={keyOf(r)}
                aria-selected={here || undefined}
                className={cn(GRID, "rounded-lg px-2 py-1.5", here ? "bg-muted" : "hover:bg-foreground/5")}
                onClick={() => {
                  if (!here) setAt({ key: keyOf(r), letter: r.letters?.includes(letter) ? letter : (r.letters?.[0] ?? "") });
                  setOpen(true);
                }}
              >
                <span role="rowheader" className="min-w-0">
                  <span className="block truncate font-medium">{r.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{where(r)}</span>
                </span>
                {Array.from({ length: width }, (_, n) => {
                  const l = r.letters?.[n];
                  if (!l) return <span key={n} />;
                  const failed = !!t?.results.find((res) => res.letter === l)?.unfinished;
                  const m = markOf(j, l);
                  const cursor = here && l === letter;
                  return (
                    <button
                      key={l}
                      type="button"
                      role="gridcell"
                      tabIndex={cursor ? 0 : -1}
                      data-at={cursor ? "" : undefined}
                      aria-label={`${r.title}, result ${l}, ${markWords(m, failed)}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setAt({ key: keyOf(r), letter: l });
                        setOpen(true);
                      }}
                      className={cn(
                        "flex size-8 items-center justify-center justify-self-center rounded-md max-sm:w-full max-sm:max-w-8 hover:bg-foreground/5",
                        cursor ? "bg-background ring-2 ring-ring" : null,
                      )}
                    >
                      <RankMark mark={m} failed={failed} />
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {row ? (
        <aside className={cn("flex w-1/2 max-w-[760px] shrink-0 flex-col border-s border-border max-lg:min-h-0 max-lg:w-full max-lg:max-w-none max-lg:flex-1 max-lg:border-s-0", open ? null : "max-lg:hidden")}>
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4 lg:hidden">
            <Button variant="ghost" size="icon-sm" aria-label="Back to the tests" className="-ms-1.5" onClick={() => setOpen(false)}>
              <ArrowLeft />
            </Button>
            <span className="min-w-0 flex-1 truncate font-medium">{row.title}</span>
          </div>
          <Region loading={!task && unread === null} label="Loading the results" bones={() => <PaneBones />} fill>
            {!task && unread !== null ? (
              <div role="alert" className="flex flex-col items-start gap-2 p-4">
                <StatusMark state="failed" word="These results could not be read" detail={unread || undefined} wrap />
                <Button variant="secondary" size="sm" onClick={() => readAgain(row.runId, row.taskId)}>
                  Retry
                </Button>
              </div>
            ) : task ? (
              task.revealed && !again.has(keyOf(row)) ? (
                <Revealed task={task} letters={letters} initialRecord={initial?.record && initial.taskId === row.taskId ? initial.letter : undefined} onAgain={() => setAgain(new Set([...again, keyOf(row)]))} onNext={() => {
                  onDone?.(row);
                  moveTo(index + 1 < rows.length ? index + 1 : index - 1);
                }} />
              ) : (
                <Pane
                  key={keyOf(row)}
                  task={task}
                  letter={letter}
                  letters={letters}
                  judgment={saved}
                  reasonRef={reason}
                  draftRef={draftRef}
                  onLetter={(l) => setAt({ key: keyOf(row), letter: l })}
                  onJudge={mark}
                  onReveal={show}
                  onStep={(by) => setAt({ key: keyOf(row), letter: letters[step(letters.indexOf(letter), by, letters.length)] ?? letter })}
                  onReread={() => readAgain(row.runId, row.taskId)}
                  initial={initial?.taskId === row.taskId ? initial : undefined}
                  onReason={(text) => void changeJudgment(row.runId, row.taskId, (j) => ({ ...j, reason: text }))}
                  problem={problem}
                  backToGrid={() => grid.current?.querySelector<HTMLElement>("[data-at]")?.focus()}
                />
              )
            ) : null}
          </Region>
        </aside>
      ) : null}
    </div>
  );
}

function Pane({
  task,
  letter,
  letters,
  judgment,
  reasonRef,
  draftRef,
  onLetter,
  onJudge,
  onReveal,
  onReason,
  problem,
  backToGrid,
  onStep,
  onReread,
  initial,
}: {
  task: JudgeTask;
  letter: string;
  letters: readonly string[];
  judgment: JudgmentInput;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  draftRef: RefObject<string | null>;
  onLetter: (letter: string) => void;
  onJudge: (change: Change) => void;
  onReveal: () => void;
  onReason: (text: string) => void;
  /** His last save or Reveal did not hold. */
  problem: JudgeProblem | null;
  backToGrid: () => void;
  /** An arrow pressed inside a page that did not use it. */
  onStep: (by: -1 | 1) => void;
  /** Read the test again: a page's address had gone. */
  onReread: () => void;
  initial?: { part?: Part; large?: boolean };
}) {
  const [brief, setBrief] = useState(false);
  /** The part he chose, kept from letter to letter so he compares like with like; none yet: each opens on its own. */
  const [chosen, setPart] = useState<Part | null>(initial?.part ?? null);
  const [picked, setPicked] = useState<Readonly<Record<string, number>>>({});
  const [large, setLarge] = useState(!!initial?.large);
  /** His Retries on a page that did not load: each draws it anew. */
  const [turn, setTurn] = useState(0);
  const reread = () => (onReread(), setTurn(turn + 1));
  const reasonId = useId();
  const [draft, setDraft] = useState(judgment.reason);
  const result = task.results.find((r) => r.letter === letter);
  const complete = judgmentComplete(judgment, letters);
  const parts = result ? partsOf(result) : [];
  const part: Part = result ? (chosen && parts.includes(chosen) ? chosen : openPart(result)) : "reply";
  const pages = result?.pages ?? [];
  const at = Math.min(picked[letter] ?? openPage(pages), pages.length - 1);
  const page = pages[at];
  const pick = (l: string, i: number) => setPicked({ ...picked, [l]: i });
  const ranks = <RankGroup letter={letter} letters={letters} judgment={judgment} onJudge={onJudge} />;
  const mark = (move: KeyMove) => {
    if ("rank" in move) onJudge((j) => rank(j, letter, move.rank));
    else if ("unusable" in move) onJudge((j) => unusable(j, letter));
    else if ("clear" in move) onJudge((j) => clear(j, letter));
  };
  // The reason waits for a pause in his typing, and is kept when he leaves the field.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = (text: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    draftRef.current = null;
    if (text !== judgment.reason) onReason(text);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 px-4 max-lg:gap-y-1 max-lg:pt-1">
        {/* On a desktop the table's ring says which letter is in front; a phone has no table beside the pane. */}
        <div className="lg:hidden">
          <ChoiceToggle label="Result" value={brief ? "" : letter} onChange={(l) => (setBrief(false), onLetter(l))} options={letters.map((l) => ({ value: l, label: l }))} />
        </div>
        {parts.length > 1 ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 max-lg:order-last max-lg:basis-full">
            <Tabs value={brief ? null : part} onValueChange={(next) => (setBrief(false), setPart(next as Part))}>
              <TabsList className="-ms-0.5">
                {parts.map((p) => (
                  <TabsTrigger key={p} value={p} className="gap-1.5 px-2.5">
                    {p === "page" ? (pages.length > 1 ? "Pages" : "Page") : p === "files" ? "Files" : result?.reply || !result?.diff ? "Reply" : "Change"}
                    {p === "files" && result?.files.length ? <span className="font-normal tabular-nums text-muted-foreground">{result.files.length + result.moreFiles}</span> : null}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {part === "page" && !brief ? (
              <>
                <PagePicker pages={pages} value={at} onChange={(i) => pick(letter, i)} className="max-w-48" />
                <Tip label="Open large">
                  <Button variant="ghost" size="icon-sm" aria-label="Open large" className="text-muted-foreground" onClick={() => setLarge(true)}>
                    <Maximize2 />
                  </Button>
                </Tip>
              </>
            ) : null}
          </div>
        ) : null}
        <Button variant="ghost" size="sm" className="ms-auto -me-2" aria-pressed={brief} onClick={() => setBrief(!brief)}>
          Brief
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-2 pb-4">
        {brief ? (
          <div className="text-[14px] leading-[22px]">
            <AgentMarkdown text={task.brief} />
          </div>
        ) : !result ? null : part === "page" && page ? (
          // Drawn once: while it is large, the pane under it holds none.
          large ? null : <JudgedPage key={`${turn} ${page.url}`} page={page} onStep={onStep} onEscape={backToGrid} onRetry={reread} />
        ) : part === "files" ? (
          <FilesView key={letter} of={{ runId: task.runId, taskId: task.taskId, letter }} files={result.files} more={result.moreFiles} lost={result.filesLost} />
        ) : (
          <ResultView result={result} />
        )}
      </div>
      {large ? <LargePages key={turn} task={task} letter={letter} letters={letters} picked={picked} rank={ranks} onPick={pick} onLetter={onLetter} onMark={mark} onRetry={reread} onClose={() => (setLarge(false), backToGrid())} /> : null}
      <div className="flex shrink-0 flex-col gap-3 border-t border-border p-4">
        {problem ? (
          <div role="alert" className="flex min-h-7 items-center gap-3">
            <StatusMark state="failed" word={problem.words} detail={problem.why || undefined} className="min-w-0 flex-1" />
            <Button variant="ghost" size="sm" className="-me-2.5" onClick={problem.retry}>
              Retry
            </Button>
          </div>
        ) : null}
        <div className="flex items-center gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-1">
          <span className="w-14 shrink-0 text-xs font-medium text-muted-foreground">Rank {letter}</span>
          {ranks}
        </div>
        {/* The reason is the test's, not the letter's: its own label on the rank's column. */}
        <div className="flex items-start gap-3 max-sm:flex-col max-sm:gap-1">
          <label htmlFor={reasonId} className="w-14 shrink-0 pt-1.5 text-xs font-medium text-muted-foreground max-sm:pt-0">
            Reason
          </label>
        <Textarea
          id={reasonId}
          ref={reasonRef}
          rows={2}
          className="min-w-0 flex-1 max-sm:w-full"
          value={draft}
          onChange={(event) => {
            const text = event.target.value;
            setDraft(text);
            draftRef.current = text;
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => flush(text), 800);
          }}
          onBlur={() => flush(draft)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              flush(draft);
              backToGrid();
            }
          }}
        />
        </div>
        <div className="flex items-center gap-3">
          {complete ? (
            <Tip label={keysWords(letters.length)}>
              <Button className="ms-auto max-sm:h-11 max-sm:flex-1" aria-keyshortcuts="Enter" onClick={onReveal}>
                Reveal
              </Button>
            </Tip>
          ) : (
            <Tip label={`Rank every result, or mark it unusable, first. ${keysWords(letters.length)}`}>
              <span className="ms-auto max-sm:flex-1">
                <Button disabled className="max-sm:h-11 max-sm:w-full">
                  Reveal
                </Button>
              </span>
            </Tip>
          )}
        </div>
      </div>
    </div>
  );
}

/** A letter's rank, or unusable: the place he presses again comes off. */
function RankGroup({ letter, letters, judgment, onJudge }: { letter: string; letters: readonly string[]; judgment: JudgmentInput; onJudge: (change: Change) => void }) {
  const m = markOf(judgment, letter);
  const value = m === "unusable" ? ["x"] : m ? [String(m.rank)] : [];
  return (
    <ToggleGroup
      aria-label={`Rank ${letter}`}
      size="sm"
      value={value}
      onValueChange={(next: string[]) => {
        const pick = next.find((v) => !value.includes(v));
        if (pick === "x") onJudge((j) => unusable(j, letter));
        else if (pick) onJudge((j) => rank(j, letter, Number(pick)));
        else onJudge((j) => clear(j, letter));
      }}
      className="flex-wrap"
    >
      {letters.map((_, i) => (
        <ToggleGroupItem key={i} value={String(i + 1)} className="px-2.5 max-sm:h-11 max-sm:px-3">
          {ordinal(i + 1)}
        </ToggleGroupItem>
      ))}
      <ToggleGroupItem value="x" className="px-2.5 max-sm:h-11 max-sm:px-3">
        Unusable
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/**
 * Who made what, best first: each letter's model with the computer that ran
 * it under its name, what it took, and the way to read what its thread did;
 * his reason under the rows. Drawn only for a revealed test.
 */
function Revealed({ task, letters, initialRecord, onAgain, onNext }: { task: JudgeTask; letters: readonly string[]; initialRecord?: string; onAgain: () => void; onNext: () => void }) {
  const judgment = judgmentOf(task.judgment);
  const order = [...letters].sort((a, b) => place(judgment, a) - place(judgment, b));
  /** The letter whose record is open. */
  const [record, setRecord] = useState<string | null>(initialRecord ?? null);
  const reading = record ? task.revealed?.[record] : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4">
        <div className="flex flex-col">
          {order.map((l) => {
            const seat = task.revealed?.[l];
            const m = markOf(judgment, l);
            const failed = !!task.results.find((r) => r.letter === l)?.unfinished;
            return (
              <div key={l} className="grid min-h-13 grid-cols-[1.25rem_1.25rem_minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-border py-2 first:border-t-0">
                <RankMark mark={m} failed={failed} className="justify-self-center" />
                <LetterTile letter={l} />
                {seat ? (
                  <span className="flex min-w-0 flex-col">
                    <ModelName provider={seat.provider} model={seat.model} className={m && m !== "unusable" && m.rank === 1 ? "font-medium" : undefined} />
                    {/* Under the name, on the name's own edge (past the 12px mark and its 6px gap). */}
                    {seat.computer ? <span className="truncate ps-4.5 text-xs text-muted-foreground">{seat.computer}</span> : null}
                  </span>
                ) : (
                  <span />
                )}
                {seat ? (
                  <span className="flex flex-col items-end text-xs tabular-nums text-muted-foreground">
                    <span>{minutesWords(seat.workedMs)}</span>
                    <span>{tokenWords(seat.tokens) || " "}</span>
                  </span>
                ) : (
                  <span />
                )}
                {seat ? (
                  // On a phone the words would cut the model's name: the press keeps its place as a glyph.
                  <Button variant="ghost" size="sm" className="-me-2.5 text-muted-foreground hover:text-foreground max-sm:-me-2 max-sm:h-11 max-sm:min-w-11 max-sm:px-2" aria-label={`What ${l} did`} onClick={() => setRecord(l)}>
                    <span className="max-sm:hidden">What it did</span>
                    <ListView className="sm:hidden" />
                  </Button>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>
        {judgment.reason ? <p className="m-0 mt-4 text-pretty whitespace-pre-wrap">{judgment.reason}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border p-4">
        <Button variant="ghost" className="-ms-2.5 max-sm:h-11" onClick={onAgain}>
          Judge again
        </Button>
        <Button className="ms-auto max-sm:h-11 max-sm:flex-1" onClick={onNext}>
          Next test
        </Button>
      </div>
      {record && reading ? <RecordDialog letter={record} seat={reading} onClose={() => setRecord(null)} /> : null}
    </div>
  );
}

const place = (j: JudgmentInput, letter: string): number => (j.unusable.includes(letter) ? 98 : (j.ranks[letter] ?? 99));

/** The pane's shape while its results are read. */
function PaneBones() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center px-4">
        <span className="text-sm">A B C D</span>
      </div>
      <div className="flex flex-col gap-2 px-4 pt-2 text-[14px] leading-[22px]">
        <p className="m-0">The result each model left, under the letter it wears until Reveal.</p>
        <p className="m-0">Its reply, the file it wrote and the change it made, as the host kept them.</p>
      </div>
    </div>
  );
}
