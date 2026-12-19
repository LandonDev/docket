import type { ReactNode } from "react";
import { ArrowLeft, CircleAlert } from "../../../chrome/icons";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Spinner } from "../../../components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/cn";
import { AttemptState, Head, Keys, LetterTile, Model, Rank, RankPick, Result, Spend, Stage, Where } from "./parts";
import { KIND_WORD, LETTERS, LOG, RIGHT_NOW, RUNBOOK, SUITE, judged, mins, money, running, testOf, toJudge, type Letter, type Test } from "./sample";
import { MakeTest, ThreadCard } from "./shared";

/**
 * Look A, the judging table. Every test that waits is a row and every hidden
 * result a cell: he walks the grid with the arrow keys, the result under the
 * cursor fills the pane beside it, and a number key ranks it. Twelve tests are
 * judged without leaving one screen.
 */

type Scene = "judge" | "result" | "revealed" | "running" | "empty" | "runbook" | "new" | "fromThread" | "card";
type View = "judge" | "running" | "judged";

const idle = (): void => {};
const GRID = "grid grid-cols-[minmax(0,1fr)_repeat(4,2.5rem)_4.5rem] items-center gap-x-1 max-sm:grid-cols-[minmax(0,1fr)_repeat(4,2rem)]";

function Views({ view }: { view: View }) {
  const tab = (value: View, word: string, count: number) => (
    <TabsTrigger value={value} className="gap-1.5 px-2.5">
      {word}
      <span className="font-normal tabular-nums text-muted-foreground">{count}</span>
    </TabsTrigger>
  );
  return (
    <Tabs value={view}>
      <TabsList>
        {tab("judge", "To judge", toJudge.length)}
        {tab("running", "Running", running.length)}
        {tab("judged", "Judged", judged.length)}
      </TabsList>
    </Tabs>
  );
}

function Cell({ test, letter, at, run }: { test: Test; letter: Letter; at: boolean; run?: boolean }) {
  const attempt = test.attempts.find((row) => row.letter === letter);
  if (!attempt) return <span />;
  return (
    <button
      type="button"
      aria-label={`${test.title}, result ${letter}`}
      className={cn("flex size-8 items-center justify-center justify-self-center rounded-md hover:bg-foreground/5 active:bg-foreground/12", at ? "bg-background outline outline-2 -outline-offset-2 outline-ring" : null)}
    >
      {attempt.state === "failed" ? (
        <CircleAlert className="size-3.5 text-destructive" />
      ) : run ? (
        attempt.state === "working" ? <Spinner className="size-3.5" /> : <AttemptStateGlyph done={attempt.state === "done"} />
      ) : (
        <Rank rank={attempt.rank} />
      )}
    </button>
  );
}

function AttemptStateGlyph({ done }: { done: boolean }) {
  return <span className={cn("size-1.5 rounded-full", done ? "bg-foreground" : "bg-border")} />;
}

function Grid({ tests, selected, at, run }: { tests: readonly Test[]; selected: string; at: Letter; run?: boolean }) {
  return (
    <div className="flex flex-col">
      <div className={cn(GRID, "h-8 px-2 text-xs font-medium text-muted-foreground")}>
        <span>Test</span>
        {LETTERS.map((letter) => (
          <span key={letter} className="text-center">
            {letter}
          </span>
        ))}
        <span className="text-end max-sm:hidden">{run ? "Started" : "Finished"}</span>
      </div>
      {tests.map((test) => (
        <div key={test.id} aria-current={test.id === selected || undefined} className={cn(GRID, "rounded-lg px-2 py-1.5", test.id === selected ? "bg-muted" : "hover:bg-foreground/5")}>
          <span className="min-w-0">
            <span className="block truncate font-medium">{test.title}</span>
            <Where test={test} />
          </span>
          {LETTERS.map((letter) => (
            <Cell key={letter} test={test} letter={letter} at={test.id === selected && letter === at} run={run} />
          ))}
          <span className="text-end text-xs tabular-nums text-muted-foreground max-sm:hidden">{test.day}</span>
        </div>
      ))}
    </div>
  );
}

function Side({ children, className }: { children: ReactNode; className?: string }) {
  return <aside className={cn("flex w-1/2 max-w-[760px] shrink-0 flex-col border-s border-border max-lg:min-h-0 max-lg:w-full max-lg:max-w-none max-lg:flex-1 max-lg:border-s-0", className)}>{children}</aside>;
}

function PaneBack({ test }: { test: Test }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 lg:hidden">
      <Button variant="ghost" size="icon-sm" aria-label="Back" className="-ms-1.5">
        <ArrowLeft />
      </Button>
      <span className="min-w-0 flex-1 truncate font-medium">{test.title}</span>
    </div>
  );
}

function Peek({ test, at, phone }: { test: Test; at: Letter; phone: boolean }) {
  const attempt = test.attempts.find((row) => row.letter === at)!;
  return (
    <Side className={phone ? undefined : "max-lg:hidden"}>
      <PaneBack test={test} />
      <div className="flex h-11 shrink-0 items-center gap-3 px-4">
        <ChoiceToggle label="Result" value={at} onChange={idle} options={test.attempts.map(({ letter }) => ({ value: letter, label: letter }))} />
        <span className="text-xs tabular-nums text-muted-foreground">
          {mins(attempt.minutes)}, {money(attempt.cost)}
        </span>
        <Button variant="ghost" size="sm" className="ms-auto">
          Brief
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pb-4 text-[14px] max-lg:text-[7.5px]">
        <Result test={test} letter={at} className={test.kind === "web" ? undefined : "text-[13px]"} />
      </div>
      <div className="flex shrink-0 flex-col gap-3 border-t border-border p-4">
        <RankPick letter={at} rank={attempt.rank} count={test.attempts.length} />
        <Textarea rows={2} aria-label="Reason" placeholder="Why" defaultValue={test.reason ?? ""} />
        <div className="flex items-center gap-3">
          <Keys className="max-lg:hidden" keys={[["← →", "Result"], ["↑ ↓", "Test"], ["1–4", "Rank"]]} />
          <Button className="ms-auto max-sm:h-11 max-sm:flex-1">Reveal</Button>
        </div>
      </div>
    </Side>
  );
}

function Revealed({ test, phone }: { test: Test; phone: boolean }) {
  const order = [...test.attempts].sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9));
  return (
    <Side className={phone ? undefined : "max-lg:hidden"}>
      <PaneBack test={test} />
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4">
        <div className="flex flex-col">
          {order.map((attempt) => (
            <div key={attempt.letter} className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0">
              <Rank rank={attempt.rank} />
              <LetterTile letter={attempt.letter} />
              <Model id={attempt.model} className={cn("flex-1", attempt.rank === 1 ? "font-medium" : null)} />
              <Spend attempt={attempt} />
            </div>
          ))}
        </div>
        <p className="m-0 mt-4 text-pretty">{test.reason}</p>
        <p className="m-0 mt-4 text-xs text-muted-foreground">Web screen in the runbook: Fable 5.2 leads, 7 of 10.</p>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border p-4">
        <Keys className="max-lg:hidden" keys={[["⏎", "Next test"]]} />
        <Button className="ms-auto max-sm:h-11 max-sm:flex-1">Next test</Button>
      </div>
    </Side>
  );
}

function Run({ test }: { test: Test }) {
  return (
    <Side className="max-lg:border-t max-lg:border-border">
      <div className="flex flex-col p-4">
        {test.attempts.map((attempt) => (
          <div key={attempt.letter} className="flex min-h-12 items-center gap-3 border-t border-border py-2 first:border-t-0">
            <LetterTile letter={attempt.letter} />
            <span className="min-w-0 flex-1">
              <AttemptState attempt={attempt} />
            </span>
            {attempt.state === "failed" ? (
              <Button variant="ghost" size="sm">
                Run again
              </Button>
            ) : (
              <Spend attempt={attempt} />
            )}
          </div>
        ))}
      </div>
    </Side>
  );
}

function Tests({ scene }: { scene: Scene }) {
  const run = scene === "running";
  const tests = run ? running : toJudge;
  const test = run ? running[0] : testOf("pricing");
  const at: Letter = run ? "B" : "C";
  const phoneResult = scene === "result" || scene === "revealed";
  return (
    <div className="flex min-h-0 flex-1 max-lg:flex-col">
      <div className={cn("flex min-w-0 flex-1 flex-col", phoneResult ? "max-lg:hidden" : null, run ? "max-lg:flex-none" : null)}>
        <div className="flex h-12 shrink-0 items-center px-6 max-sm:px-4">
          <Views view={run ? "running" : "judge"} />
        </div>
        <div className={cn("min-h-0 overflow-x-hidden overflow-y-auto px-4 pb-4 max-sm:px-2", run ? null : "flex-1")}>
          <Grid tests={tests} selected={test.id} at={at} run={run} />
        </div>
      </div>
      {run ? <Run test={test} /> : scene === "revealed" ? <Revealed test={test} phone /> : <Peek test={test} at={at} phone={phoneResult} />}
    </div>
  );
}

function Runbook() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-5 max-sm:px-4">
        <section>
          <h2 className="m-0 text-xs font-medium text-muted-foreground">Right now</h2>
          <div className="mt-2 flex flex-col">
            {RIGHT_NOW.map(({ model, line, tone }) => (
              <div key={model} className="grid min-h-10 grid-cols-[11rem_minmax(0,1fr)_auto] items-center gap-3 border-t border-border first:border-t-0 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2">
                <Model id={model} />
                <span className={cn("max-sm:col-start-1 max-sm:row-start-2 max-sm:text-xs", tone === "warning" ? "text-warning" : "text-muted-foreground")}>{line}</span>
                {model === "ember" ? (
                  <Button variant="ghost" size="sm" className="max-sm:row-span-2">
                    Run 15 tests
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
        <section>
          <div className="flex h-5 items-center">
            <h2 className="m-0 flex-1 text-xs font-medium text-muted-foreground">Best by kind, from your rankings</h2>
            <Button variant="ghost" size="sm" className="-my-1">
              What a thread reads
            </Button>
          </div>
          <Table className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead>Kind of work</TableHead>
                <TableHead className="lg:hidden">Best</TableHead>
                {SUITE.map((id) => (
                  <TableHead key={id} className="w-20 text-end max-lg:hidden">
                    <Model id={id} short className="justify-end text-xs text-muted-foreground" />
                  </TableHead>
                ))}
                <TableHead className="w-20 text-end max-lg:hidden">Judged</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {RUNBOOK.map((row) => (
                <TableRow key={row.kind}>
                  <TableCell className="h-auto py-2.5 whitespace-normal">
                    <span className="block font-medium">{KIND_WORD[row.kind]}</span>
                    <span className="block max-w-md text-xs text-pretty text-muted-foreground">{row.words}</span>
                  </TableCell>
                  <TableCell className="h-auto py-2.5 align-top lg:hidden">
                    <Model id={row.best} />
                    <span className="block text-xs text-muted-foreground">
                      {row.wins[0][1]} of {row.judged}
                    </span>
                  </TableCell>
                  {SUITE.map((id) => {
                    const won = row.wins.find(([model]) => model === id)?.[1];
                    return (
                      <TableCell key={id} className={cn("h-auto py-2.5 text-end align-top max-lg:hidden", id === row.best ? "font-semibold text-foreground" : "text-muted-foreground")}>
                        {won ?? ""}
                      </TableCell>
                    );
                  })}
                  <TableCell className="h-auto py-2.5 text-end align-top text-muted-foreground max-lg:hidden">{row.judged}</TableCell>
                  <TableCell className="h-auto py-1.5 text-end align-top">
                    <Button variant="ghost" size="sm" className="-me-2.5 text-muted-foreground">
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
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

export function LookTable({ scene = "judge" }: { scene?: Scene }) {
  if (scene === "card") return <Stage><ThreadCard /></Stage>;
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
  if (scene === "runbook") {
    return (
      <Stage>
        <Head tab="runbook" verb={false} />
        <Runbook />
      </Stage>
    );
  }
  return (
    <Stage>
      <Head tab="tests" />
      <Tests scene={scene === "new" || scene === "fromThread" ? "judge" : scene} />
      {scene === "new" ? <MakeTest /> : scene === "fromThread" ? <MakeTest from /> : null}
    </Stage>
  );
}
