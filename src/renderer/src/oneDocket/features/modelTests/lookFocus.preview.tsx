import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "../../../chrome/icons";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Input } from "../../../components/ui/input";
import { StatusMark } from "../../../components/ui/status";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/cn";
import { AttemptState, Head, Keys, LetterTile, Model, Rank, RankPick, Result, Stage, Where } from "./parts";
import { KIND_WORD, LOG, RIGHT_NOW, RUNBOOK, judged, mins, money, running, testOf, toJudge, type Attempt, type Letter, type Test } from "./sample";
import { MakeTest, ThreadCard } from "./shared";

/**
 * Look B, one at a time. The place is a short list and one button. Judging
 * takes the whole pane: one test, its results side by side, nothing else. He
 * presses the letters in the order he likes them, writes a line, reveals, and
 * the next test is already there.
 */

type Scene = "home" | "judge" | "diff" | "tie" | "running" | "empty" | "runbook" | "new" | "fromThread" | "card";

const idle = (): void => {};

function Row({ test, children }: { test: Test; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-4 border-t border-border py-2 first:border-t-0">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{test.title}</span>
        <Where test={test} />
      </span>
      {children}
    </div>
  );
}

function Winner({ test }: { test: Test }) {
  const best = test.attempts.filter((attempt) => attempt.rank === 1);
  return (
    <span className="flex shrink-0 flex-col items-end">
      {best.map((attempt) => (
        <Model key={attempt.letter} id={attempt.model} />
      ))}
    </span>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="m-0 text-xs font-medium text-muted-foreground">{title}</h2>
      <div className="mt-1 flex flex-col">{children}</div>
    </section>
  );
}

function Home() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-6 max-sm:px-4">
        <section>
          <div className="flex items-center gap-4">
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold tracking-[-0.01em]">{toJudge.length} tests to judge</span>
              <span className="block text-xs text-muted-foreground">The oldest finished Dec 16</span>
            </span>
            <Button className="max-sm:h-11 max-sm:px-4">Start judging</Button>
          </div>
          <div className="mt-3 flex flex-col">
            {toJudge.map((test) => (
              <Row key={test.id} test={test}>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{test.day}</span>
              </Row>
            ))}
          </div>
        </section>
        <Group title="Running">
          {running.map((test) => (
            <Row key={test.id} test={test}>
              <StatusMark state="working" word={false} detail="1 of 4 done, 1 failed" />
            </Row>
          ))}
        </Group>
        <Group title="Judged">
          {judged.map((test) => (
            <Row key={test.id} test={test}>
              <Winner test={test} />
            </Row>
          ))}
        </Group>
      </div>
    </div>
  );
}

/** The bar a full-pane test keeps: the way out, what it is, where he is in the queue. */
function Bar({ test, place }: { test: Test; place?: string }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
      <Button variant="ghost" size="icon-sm" aria-label="Close">
        <X />
      </Button>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{test.title}</span>
        <Where test={test} />
      </span>
      <Button variant="ghost" size="sm">
        Brief
      </Button>
      {place ? (
        <span className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Previous test">
            <ChevronLeft />
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">{place}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Next test">
            <ChevronRight />
          </Button>
        </span>
      ) : null}
    </header>
  );
}

function ColumnHead({ attempt, revealed, running: run }: { attempt: Attempt; revealed?: boolean; running?: boolean }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2">
      <LetterTile letter={attempt.letter} />
      {revealed ? <Model id={attempt.model} className={attempt.rank === 1 ? "font-medium" : undefined} /> : null}
      <span className={cn("text-xs tabular-nums text-muted-foreground", revealed ? "ms-auto" : null)}>
        {[mins(attempt.minutes), money(attempt.cost)].filter(Boolean).join(", ")}
      </span>
      {run ? null : <Rank rank={attempt.rank} className={revealed ? undefined : "ms-auto"} />}
    </div>
  );
}

/** Results side by side: pictures two by two when there are four, everything else in columns. */
function Results({ test, at, revealed, run }: { test: Test; at: Letter; revealed?: boolean; run?: boolean }) {
  const four = test.attempts.length === 4;
  const pictures = test.kind === "web";
  return (
    <div
      className={cn(
        "grid min-h-0 flex-1 content-start gap-x-6 gap-y-2 overflow-x-hidden overflow-y-auto px-6 pb-4 pt-2 max-lg:grid-cols-1 max-sm:px-4",
        pictures && four ? "mx-auto w-full max-w-[1080px] grid-cols-2" : four ? "grid-cols-4" : "grid-cols-3",
      )}
    >
      {test.attempts.map((attempt) => (
        <section key={attempt.letter} className={cn("flex min-w-0 flex-col", attempt.letter === at ? null : "max-lg:hidden")}>
          <ColumnHead attempt={attempt} revealed={revealed} running={run} />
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
            <div className={pictures ? (four ? "text-[10.5px] max-lg:text-[7.5px]" : "text-[9px] max-lg:text-[7.5px]") : undefined}>
              <Result test={test} letter={attempt.letter} />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function Judging({ test, at, place }: { test: Test; at: Letter; place: string }) {
  const count = test.attempts.length;
  return (
    <>
      <Bar test={test} place={place} />
      <div className="flex h-11 shrink-0 items-center px-4 lg:hidden">
        <ChoiceToggle label="Result" value={at} onChange={idle} options={test.attempts.map(({ letter }) => ({ value: letter, label: letter }))} />
      </div>
      <Results test={test} at={at} />
      <footer className="flex shrink-0 items-center gap-4 border-t border-border px-6 py-3 max-lg:flex-col max-lg:items-stretch max-lg:gap-3 max-sm:px-4">
        <RankPick className="lg:hidden" letter={at} rank={test.attempts.find((attempt) => attempt.letter === at)?.rank} count={count} />
        <Input aria-label="Reason" placeholder="Why" defaultValue={test.reason ?? ""} className="min-w-0 flex-1 max-lg:hidden" />
        <Textarea rows={2} aria-label="Reason" placeholder="Why" defaultValue={test.reason ?? ""} className="lg:hidden" />
        <Keys className="max-lg:hidden" keys={[[count === 4 ? "A–D" : "A–C", "Rank next"], ["=", "Tie"], ["⌫", "Undo"]]} />
        <Button className="max-lg:h-11">Reveal</Button>
      </footer>
    </>
  );
}

function Revealed({ test, at, place }: { test: Test; at: Letter; place: string }) {
  return (
    <>
      <Bar test={test} place={place} />
      <div className="flex h-11 shrink-0 items-center px-4 lg:hidden">
        <ChoiceToggle label="Result" value={at} onChange={idle} options={test.attempts.map(({ letter }) => ({ value: letter, label: letter }))} />
      </div>
      <Results test={test} at={at} revealed />
      <footer className="flex shrink-0 items-center gap-6 border-t border-border px-6 py-3 max-lg:flex-col max-lg:items-stretch max-lg:gap-3 max-sm:px-4">
        <span className="min-w-0 flex-1">
          <span className="block text-pretty">{test.reason}</span>
          <span className="block text-xs text-muted-foreground">Written answer in the runbook: Fable 5.2 and Opus 5.5 share this win.</span>
        </span>
        <Keys className="max-lg:hidden" keys={[["⏎", "Next test"]]} />
        <Button className="max-lg:h-11">Next test</Button>
      </footer>
    </>
  );
}

function Running({ test }: { test: Test }) {
  return (
    <>
      <Bar test={test} />
      <div className="flex h-11 shrink-0 items-center px-4 lg:hidden">
        <ChoiceToggle label="Result" value="C" onChange={idle} options={test.attempts.map(({ letter }) => ({ value: letter, label: letter }))} />
      </div>
      <Results test={test} at="C" run />
      <footer className="flex shrink-0 items-center gap-4 border-t border-border px-6 py-3 max-sm:px-4">
        <StatusMark state="working" word={false} detail="1 of 4 done, 1 failed" className="min-w-0 flex-1" />
        <Button variant="ghost">Stop</Button>
        <Button variant="secondary">Judge what finished</Button>
      </footer>
    </>
  );
}

function Runbook() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-6 max-sm:px-4">
        <Group title="Right now">
          {RIGHT_NOW.map(({ model, line, tone }) => (
            <div key={model} className="flex min-h-10 items-center gap-3 border-t border-border py-1.5 first:border-t-0">
              <span className="min-w-0 flex-1">
                <Model id={model} />
                <span className={cn("block text-xs", tone === "warning" ? "text-warning" : "text-muted-foreground")}>{line}</span>
              </span>
              {model === "ember" ? (
                <Button variant="ghost" size="sm">
                  Run 15 tests
                </Button>
              ) : null}
            </div>
          ))}
        </Group>
        {RUNBOOK.map((row, index) => (
          <section key={row.kind}>
            <div className="flex h-6 items-center gap-3">
              <h2 className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold">{KIND_WORD[row.kind]}</h2>
              {index === 1 ? null : (
                <Button variant="ghost" size="sm" className="-me-2.5 text-muted-foreground">
                  Edit
                </Button>
              )}
            </div>
            {index === 1 ? (
              <div className="mt-2 flex flex-col gap-2">
                <Textarea rows={3} aria-label={`Your words on ${KIND_WORD[row.kind]}`} defaultValue={row.words} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm">
                    Cancel
                  </Button>
                  <Button size="sm">Save</Button>
                </div>
              </div>
            ) : (
              <p className="m-0 mt-1 text-pretty">{row.words}</p>
            )}
            <div className="mt-3 flex flex-col">
              {row.wins.map(([model, won]) => (
                <div key={model} className="flex h-7 items-center gap-3">
                  <Model id={model} className={cn("flex-1", model === row.best ? "font-medium" : "text-muted-foreground")} />
                  <span className={cn("text-xs tabular-nums", model === row.best ? "text-foreground" : "text-muted-foreground")}>
                    {won} of {row.judged}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
        <Group title="Findings">
          {LOG.map((entry) => (
            <div key={entry.day + entry.line} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-3 border-t border-border py-2.5 first:border-t-0">
              <span className="text-xs leading-5 tabular-nums text-muted-foreground">{entry.day}</span>
              <span className="text-pretty">{entry.line}</span>
            </div>
          ))}
        </Group>
      </div>
    </div>
  );
}

export function LookFocus({ scene = "home" }: { scene?: Scene }) {
  if (scene === "card") return <Stage><ThreadCard /></Stage>;
  if (scene === "judge") return <Stage><Judging test={testOf("pricing")} at="C" place="1 of 12" /></Stage>;
  if (scene === "diff") return <Stage><Judging test={testOf("auction")} at="B" place="2 of 12" /></Stage>;
  if (scene === "tie") return <Stage><Revealed test={testOf("welcome")} at="A" place="3 of 12" /></Stage>;
  if (scene === "running") return <Stage><Running test={testOf("kiosk")} /></Stage>;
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
      <Home />
      {scene === "new" ? <MakeTest /> : scene === "fromThread" ? <MakeTest from /> : null}
    </Stage>
  );
}

