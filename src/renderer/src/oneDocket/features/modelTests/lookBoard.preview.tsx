import type { ReactNode } from "react";
import { ArrowLeft, Check } from "../../../chrome/icons";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Input } from "../../../components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { StatusMark } from "../../../components/ui/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { Textarea } from "../../../components/ui/textarea";
import { Toggle } from "../../../components/ui/toggle";
import { cn } from "../../../lib/cn";
import { AttemptState, Head, Keys, LetterTile, Model, Result, Stage } from "./parts";
import { KINDS, KIND_WORD, LOG, RIGHT_NOW, RUNBOOK, SUITE, TESTS, findingOf, mins, money, testOf, type Attempt, type Kind, type Letter, type ModelId, type Test } from "./sample";
import { MakeTest, ThreadCard } from "./shared";

/**
 * Look C, the board by kind. One column per kind of work, and the column's
 * head is the runbook's finding for it: who leads, from how many judged. The
 * tests sit under the finding they feed. Judging is a pick, not a rank: he
 * marks the better ones, two marks are a tie, and the column's head moves.
 */

type Scene = "board" | "judge" | "revealed" | "running" | "kind" | "runbook" | "empty" | "new" | "fromThread" | "card";

const idle = (): void => {};
const ORDER = { judge: 0, running: 1, judged: 2 } as const;
const of = (kind: Kind): Test[] => TESTS.filter((test) => test.kind === kind).sort((a, b) => ORDER[a.state] - ORDER[b.state]);
const winners = (test: Test): Attempt[] => test.attempts.filter((attempt) => attempt.rank === 1);

/** A test under its kind: its name, then where it stands. */
function Card({ test, selected }: { test: Test; selected?: boolean }) {
  const failed = test.attempts.filter((attempt) => attempt.state === "failed").length;
  const done = test.attempts.filter((attempt) => attempt.state === "done").length;
  return (
    <button type="button" aria-current={selected || undefined} className={cn("-mx-2 flex flex-col rounded-lg px-2 py-1.5 text-start active:bg-foreground/12", selected ? "bg-muted" : "hover:bg-foreground/5")}>
      <span className={cn("line-clamp-2 text-pretty", test.state === "judged" ? "text-muted-foreground" : "font-medium")}>{test.title}</span>
      {test.state === "judged" ? (
        winners(test).map((attempt) => <Model key={attempt.letter} id={attempt.model} className="text-xs text-muted-foreground" />)
      ) : test.state === "running" ? (
        <StatusMark state="working" still word={false} detail={`${done} of ${test.attempts.length} done`} className="text-xs" />
      ) : (
        <span className="text-xs text-muted-foreground">
          {test.workspace}, {done} results
        </span>
      )}
      {failed ? <StatusMark state="failed" glyph={false} word={`${failed} failed`} className="text-xs" /> : null}
    </button>
  );
}

/** A kind's head: the kind, and under it the model that leads it. */
function KindHead({ kind, waiting }: { kind: Kind; waiting?: number }) {
  const finding = findingOf(kind);
  return (
    <button type="button" className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-lg px-2 py-1.5 text-start hover:bg-foreground/5 active:bg-foreground/12">
      <span className="truncate font-semibold">{KIND_WORD[kind]}</span>
      {waiting ? <span className="text-xs leading-5 tabular-nums text-muted-foreground">{waiting} to judge</span> : null}
      <Model id={finding.best} className="col-span-2 text-xs text-muted-foreground" />
      <span className="col-span-2 text-xs tabular-nums text-muted-foreground">
        Won {finding.wins[0][1]} of {finding.judged}
      </span>
    </button>
  );
}

function Column({ kind, selected, all }: { kind: Kind; selected?: string; all?: boolean }) {
  const tests = of(kind);
  const shown = all ? tests : tests.slice(0, 4);
  const more = findingOf(kind).judged - tests.filter((test) => test.state === "judged").length;
  return (
    <section className="flex min-w-0 flex-col">
      <KindHead kind={kind} waiting={tests.filter((test) => test.state === "judge").length} />
      <div className="mt-2 flex flex-col gap-1 border-t border-border pt-2">
        {shown.map((test) => (
          <Card key={test.id} test={test} selected={test.id === selected} />
        ))}
        {more > 0 ? <span className="py-1.5 text-xs text-muted-foreground">{more} more judged</span> : null}
      </div>
    </section>
  );
}

function Board() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="grid grid-cols-6 gap-x-6 gap-y-8 px-6 py-4 max-lg:grid-cols-1 max-sm:px-4">
        {KINDS.map((kind) => (
          <Column key={kind} kind={kind} />
        ))}
      </div>
    </div>
  );
}

function ResultHead({ attempt, revealed, picked, run }: { attempt: Attempt; revealed?: boolean; picked: boolean; run?: boolean }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2">
      <LetterTile letter={attempt.letter} />
      {revealed ? <Model id={attempt.model} className={picked ? "font-medium" : undefined} /> : null}
      <span className="text-xs tabular-nums text-muted-foreground">{[mins(attempt.minutes), money(attempt.cost)].filter(Boolean).join(", ")}</span>
      {run ? null : revealed ? (
        picked ? <Check className="ms-auto size-4" aria-label="You picked this" /> : null
      ) : (
        <Toggle size="sm" pressed={picked} aria-label={`${attempt.letter} is better`} className="ms-auto max-sm:h-11 max-sm:px-3">
          {picked ? <Check /> : null}
          Better
        </Toggle>
      )}
    </div>
  );
}

/** One test open beside its kind's column: the results side by side, and his picks. */
function Open({ test, at, picks, mode }: { test: Test; at: Letter; picks: readonly Letter[]; mode: "judge" | "revealed" | "running" }) {
  const four = test.attempts.length === 4;
  const pictures = test.kind === "web";
  const run = mode === "running";
  const revealed = mode === "revealed";
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[272px] shrink-0 flex-col overflow-x-hidden overflow-y-auto border-e border-border px-6 py-3 max-lg:hidden">
        <Column kind={test.kind} selected={test.id} all />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 lg:hidden">
          <Button variant="ghost" size="icon-sm" aria-label="Back" className="-ms-1.5">
            <ArrowLeft />
          </Button>
          <span className="min-w-0 flex-1 truncate font-medium">{test.title}</span>
        </div>
        <div className="flex h-11 shrink-0 items-center gap-3 px-6 max-sm:px-4">
          <ChoiceToggle label="Result" className="lg:hidden" value={at} onChange={idle} options={test.attempts.map(({ letter }) => ({ value: letter, label: letter }))} />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-lg:hidden">{test.from}</span>
          <Button variant="ghost" size="sm" className="ms-auto">
            Brief
          </Button>
        </div>
        <div className={cn("grid min-h-0 flex-1 content-start gap-x-6 gap-y-2 overflow-x-hidden overflow-y-auto px-6 pb-4 max-lg:grid-cols-1 max-sm:px-4", pictures || !four ? (four ? "grid-cols-2" : "grid-cols-3") : "grid-cols-4")}>
          {test.attempts.map((attempt) => (
            <section key={attempt.letter} className={cn("flex min-w-0 flex-col", attempt.letter === at ? null : "max-lg:hidden")}>
              <ResultHead attempt={attempt} revealed={revealed} picked={picks.includes(attempt.letter)} run={run} />
              {run && attempt.state !== "done" ? (
                <div className={cn("flex items-start gap-3", pictures ? "aspect-[16/10] rounded-lg border border-dashed border-border p-4" : null)}>
                  <span className="min-w-0 flex-1">
                    <AttemptState attempt={attempt} />
                  </span>
                  {attempt.state === "failed" ? (
                    <Button variant="ghost" size="sm" className="-my-1">
                      Run again
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className={pictures ? "text-[8.5px] max-lg:text-[7.5px]" : undefined}>
                  <Result test={test} letter={attempt.letter} />
                </div>
              )}
            </section>
          ))}
        </div>
        <footer className="flex shrink-0 items-center gap-4 border-t border-border px-6 py-3 max-lg:flex-col max-lg:items-stretch max-lg:gap-3 max-sm:px-4">
          {run ? (
            <>
              <StatusMark state="working" word={false} detail="1 of 4 done, 1 failed" className="min-w-0 flex-1" />
              <Button variant="secondary" className="max-lg:h-11">
                Judge what finished
              </Button>
            </>
          ) : revealed ? (
            <>
              <span className="min-w-0 flex-1">
                <span className="block text-pretty">{test.reason ?? "A and B both do the job. I could not split them."}</span>
                <span className="block text-xs text-muted-foreground">{KIND_WORD[test.kind]}: GPT-6.3 Astra 5 of 7, Fable 5.2 3 of 7.</span>
              </span>
              <Keys className="max-lg:hidden" keys={[["⏎", "Next test"]]} />
              <Button className="max-lg:h-11">Next test</Button>
            </>
          ) : (
            <>
              <Input aria-label="Reason" placeholder="Why" defaultValue="A and B both do the job. I could not split them." className="min-w-0 flex-1" />
              <Keys className="max-lg:hidden" keys={[[four ? "A–D" : "A–C", "Better"]]} />
              <Button className="max-lg:h-11">Reveal</Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

/** A kind's page in the runbook: his words, the standing, and the judged tests it comes from. */
function KindSheet({ kind }: { kind: Kind }) {
  const finding = findingOf(kind);
  const past = of(kind).filter((test) => test.state === "judged");
  return (
    <Sheet open>
      <SheetContent width={520}>
        <SheetHeader>
          <SheetTitle>{KIND_WORD[kind]}</SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto px-5 pb-5 text-[13px] leading-5">
          <section>
            <h3 className="m-0 text-xs font-medium text-muted-foreground">In your words</h3>
            <Textarea className="mt-1" rows={3} aria-label="In your words" defaultValue={finding.words} />
          </section>
          <section>
            <h3 className="m-0 text-xs font-medium text-muted-foreground">From {finding.judged} judged tests</h3>
            <div className="mt-1 flex flex-col">
              {finding.wins.map(([model, won]) => (
                <div key={model} className="flex h-8 items-center gap-3 border-t border-border first:border-t-0">
                  <Model id={model} className={cn("flex-1", model === finding.best ? "font-medium" : "text-muted-foreground")} />
                  <span className={cn("text-xs tabular-nums", model === finding.best ? "text-foreground" : "text-muted-foreground")}>won {won}</span>
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="m-0 text-xs font-medium text-muted-foreground">Why, test by test</h3>
            <div className="mt-1 flex flex-col">
              {past.map((test) => (
                <div key={test.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-border py-2.5 first:border-t-0">
                  <span className="font-medium">{test.title}</span>
                  <span className="text-end text-xs leading-5 tabular-nums text-muted-foreground">{test.day}</span>
                  <span className="col-span-2 text-pretty text-muted-foreground">{test.reason}</span>
                  <span className="col-span-2 mt-1 flex flex-wrap gap-x-3">
                    {winners(test).map((attempt) => (
                      <Model key={attempt.letter} id={attempt.model} className="text-xs" />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <Button variant="ghost" size="sm" className="-ms-2.5 self-start">
            What a thread reads
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

const FACT: Partial<Record<ModelId, { line: string; warn?: boolean }>> = Object.fromEntries(RIGHT_NOW.map(({ model, line, tone }) => [model, { line, warn: tone === "warning" }]));
const won = (kind: Kind, model: ModelId): number | undefined => findingOf(kind).wins.find(([id]) => id === model)?.[1];

/** The runbook by model: what each is best at, across the kinds, and what limits it now. */
function Runbook() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-5 max-sm:px-4">
        <Table className="max-lg:hidden">
          <TableHeader>
            <TableRow>
              <TableHead>Model</TableHead>
              {KINDS.map((kind) => (
                <TableHead key={kind} className="w-32 text-end">
                  {KIND_WORD[kind]}
                </TableHead>
              ))}
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {SUITE.map((model) => (
              <TableRow key={model}>
                <TableCell className="h-auto py-2.5">
                  <Model id={model} className="font-medium" />
                  {FACT[model] ? <span className={cn("block text-xs", FACT[model]!.warn ? "text-warning" : "text-muted-foreground")}>{FACT[model]!.line}</span> : null}
                </TableCell>
                {KINDS.map((kind) => {
                  const wins = won(kind, model);
                  const leads = findingOf(kind).best === model;
                  return (
                    <TableCell key={kind} className={cn("h-auto py-2.5 text-end align-top", leads ? "font-semibold text-foreground" : "text-muted-foreground")}>
                      {wins === undefined ? "" : `${wins} of ${findingOf(kind).judged}`}
                    </TableCell>
                  );
                })}
                <TableCell className="h-auto py-1.5 text-end align-top">
                  {model === "ember" ? (
                    <Button variant="ghost" size="sm" className="-me-2.5">
                      Run 15 tests
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-col lg:hidden">
          {SUITE.map((model) => {
            const leads = RUNBOOK.filter((row) => row.best === model).map((row) => KIND_WORD[row.kind]);
            return (
              <div key={model} className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0">
                <span className="min-w-0 flex-1">
                  <Model id={model} className="font-medium" />
                  <span className="block text-xs text-muted-foreground">{leads.length ? `Leads ${leads.join(", ")}` : "Leads nothing yet"}</span>
                  {FACT[model] ? <span className={cn("block text-xs", FACT[model]!.warn ? "text-warning" : "text-muted-foreground")}>{FACT[model]!.line}</span> : null}
                </span>
                {model === "ember" ? (
                  <Button variant="ghost" size="sm">
                    Run 15 tests
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
        <section>
          <h2 className="m-0 text-xs font-medium text-muted-foreground">Findings</h2>
          <div className="mt-2 flex flex-col">
            {LOG.map((entry) => (
              <div key={entry.day + entry.line} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 border-t border-border py-2.5 first:border-t-0">
                <span className="text-xs leading-5 tabular-nums text-muted-foreground">{entry.day}</span>
                <span className="text-pretty">{entry.line}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Frame({ tab = "tests", children }: { tab?: "tests" | "runbook"; children: ReactNode }) {
  return (
    <Stage>
      <Head tab={tab} verb={tab === "tests"} />
      {children}
    </Stage>
  );
}

export function LookBoard({ scene = "board" }: { scene?: Scene }) {
  if (scene === "card") return <Stage><ThreadCard /></Stage>;
  if (scene === "judge") return <Frame><Open test={testOf("auction")} at="B" picks={["A", "B"]} mode="judge" /></Frame>;
  if (scene === "revealed") return <Frame><Open test={testOf("auction")} at="B" picks={["A", "B"]} mode="revealed" /></Frame>;
  if (scene === "running") return <Frame><Open test={testOf("kiosk")} at="C" picks={[]} mode="running" /></Frame>;
  if (scene === "runbook") return <Frame tab="runbook"><Runbook /></Frame>;
  if (scene === "empty") {
    return (
      <Stage>
        <Head tab="tests" verb={false} />
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No tests yet</EmptyTitle>
            <EmptyDescription>Give several models one task, then judge what they made without knowing whose is whose.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button>New test…</Button>
          </EmptyContent>
        </Empty>
      </Stage>
    );
  }
  return (
    <Frame>
      <Board />
      {scene === "kind" ? <KindSheet kind="minecraft" /> : scene === "new" ? <MakeTest /> : scene === "fromThread" ? <MakeTest from /> : null}
    </Frame>
  );
}

