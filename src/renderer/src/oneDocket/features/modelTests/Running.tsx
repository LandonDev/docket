import { useEffect, useState } from "react";
import type { RunAnswer, RunHold, RunsAnswer } from "@shared/contract-modelTests";
import { seatKey, type TestTask } from "@shared/modelTests";
import { Loaded } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { modelMarkName } from "../../../surfaces/threads/ModelMark";
import { useConfirm } from "../../../chrome/confirmQueue";
import { ModelName, useModelNamer } from "./parts";
import { ask, stopRun } from "./store";

/**
 * The runs at work. A run's tests and its models are two lists: each test
 * with how many of its attempts are done, each model with how many of its
 * tests it has done. No row pairs a test with a model, so nothing here can
 * tell him later which letter was whose.
 */
export function Running({ runs, tasks, where }: { runs: RunsAnswer["runs"]; tasks: readonly TestTask[]; where: (task: TestTask) => string }) {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-10 px-6 py-5 max-sm:px-4">
        {runs.map((run) => (
          <RunBlock key={run.id} runId={run.id} title={run.title} stamp={`${run.progress.done}/${run.progress.failed}/${run.progress.live}/${run.progress.waiting}`} tasks={tasks} where={where} />
        ))}
      </div>
    </div>
  );
}

function RunBlock({ runId, title, stamp, tasks, where }: { runId: string; title: string; stamp: string; tasks: readonly TestTask[]; where: (task: TestTask) => string }) {
  const [answer, setAnswer] = useState<RunAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const confirm = useConfirm();
  // The page reads every run's counts again on its push (`stamp`); the block reads its attempts when they move.
  useEffect(() => {
    let live = true;
    ask<RunAnswer>("tests.run.get", { runId }).then(
      (a) => live && setAnswer(a),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [runId, stamp]);
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="m-0 truncate text-[13px] leading-5 font-semibold">{title}</h2>
          {answer ? <HoldLine answer={answer} /> : null}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="-me-2.5"
          onClick={() =>
            void confirm({
              title: `Stop “${title}”?`,
              body: "What has finished stays to judge. What is at work or waiting ends.",
              action: "Stop",
              danger: true,
              run: () => stopRun(runId),
            })
          }
        >
          Stop…
        </Button>
      </div>
      <Loaded data={answer} sample={SAMPLE} label="Loading the run" failed={failed && !answer ? <p className="m-0 mt-3 text-muted-foreground">This run could not be read.</p> : null}>
        {(a) => <RunLists answer={a} tasks={tasks} where={where} />}
      </Loaded>
    </section>
  );
}

/** The run's state on one line, and under it on the same edge about how long is left: neither is cut at a phone's width. */
function HoldLine({ answer }: { answer: RunAnswer }) {
  const { progress, hold } = answer;
  const nameOf = useModelNamer();
  // As many at work as he allows is a run at work, not one that waits.
  if (hold && !(hold.why === "at-once" && progress.live)) return <StatusMark state="queued" word="Waiting" detail={holdWords(hold, answer, nameOf)} />;
  return (
    <>
      <StatusMark state="working" still={progress.live === 0} detail={`${progress.done + progress.failed} of ${progress.total} done`} />
      {progress.minutesLeft ? <span className="text-xs text-muted-foreground">About {minutes(progress.minutesLeft)} left</span> : null}
    </>
  );
}

export function holdWords(hold: RunHold, answer: Pick<RunAnswer, "run">, nameOf: (provider: string, model: string) => string = modelMarkName): string {
  switch (hold.why) {
    case "at-once":
      return "As many at once as you allow";
    case "real-work":
      return "Real threads go first";
    case "no-slot":
      return "No free slot on the box";
    case "memory":
      return "The box is short of memory";
    // The line reads on from its word: "Waiting for a computer that is away".
    case "computer":
      return "for a computer that is away";
    case "room": {
      const seats = answer.run.lineup.filter((s) => hold.seats?.includes(seatKey(s))).map((s) => nameOf(s.provider, s.model));
      const back = hold.opensAt ? `, back ${clockTime(hold.opensAt)}` : "";
      return `${seats.join(", ") || "Every model"} out of room${back}`;
    }
  }
}

const minutes = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} hr`);

/**
 * A run's two lists. While the run is blind (a test of it is not revealed yet) a test's count is its attempts that
 * ended, finished or not: which did not finish is said in To judge, under its letter. A run of one test names its
 * models with no counts, since each model's count would be that test's own attempt.
 */
function RunLists({ answer, tasks, where }: { answer: RunAnswer; tasks: readonly TestTask[]; where: (task: TestTask) => string }) {
  const blind = answer.progress.blind;
  const counts = answer.tasks.length > 1;
  return (
    <div className="mt-4 flex flex-col gap-6">
      <div className="flex flex-col">
        <h3 className="m-0 mb-1 text-xs font-medium text-muted-foreground">Tests</h3>
        {answer.tasks.map((row) => {
          const task = tasks.find((t) => t.id === row.taskId);
          return (
            <div key={row.taskId} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-2 first:border-t-0">
              <span className="min-w-0">
                <span className="block truncate font-medium">{task?.title ?? row.title}</span>
                {task ? <span className="block truncate text-xs text-muted-foreground">{where(task)}</span> : null}
              </span>
              <span className="flex flex-col items-end text-xs tabular-nums">
                <span className="text-foreground">
                  {row.done + row.failed} of {row.total}
                </span>
                {row.failed && !blind ? (
                  <span className="text-destructive">{row.failed} did not finish</span>
                ) : row.live ? (
                  <span className="text-muted-foreground">{row.live} at work</span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col">
        <h3 className="m-0 mb-1 text-xs font-medium text-muted-foreground">Models</h3>
        {answer.progress.seats.map((s) => (
          <div key={seatKey(s.seat)} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-2 first:border-t-0", counts ? "min-h-12" : "min-h-9")}>
            <ModelName provider={s.seat.provider} model={s.seat.model} />
            {counts ? (
              <span className="flex flex-col items-end text-xs tabular-nums">
                <span className="text-foreground">
                  {s.done + s.failed} of {s.total}
                </span>
                {s.roomUsed !== null ? <span className="text-muted-foreground">{Math.round(s.roomUsed * 100)}% of its room used</span> : null}
              </span>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** What a run looks like while it is read: its bones are drawn from this. */
const SAMPLE: RunAnswer = {
  run: { id: "s", title: "Run", taskIds: ["a", "b"], lineup: [], settings: { atOnce: 3, yields: true, share: 0.5, minutes: null, ownModelHelpers: false, helpers: 2, fenced: false }, state: "running", skipped: [], roomAtStart: {}, createdAt: 0, endedAt: null },
  tasks: [
    { taskId: "a", title: "A test", total: 3, done: 1, failed: 0, live: 1, waiting: 1 },
    { taskId: "b", title: "Another test", total: 3, done: 1, failed: 0, live: 0, waiting: 2 },
  ],
  progress: {
    total: 6,
    done: 2,
    failed: 0,
    live: 1,
    waiting: 3,
    minutesLeft: null,
    blind: true,
    seats: [
      { seat: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, total: 2, done: 1, failed: 0, live: 1, waiting: 0, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null },
      { seat: { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" }, total: 2, done: 1, failed: 0, live: 0, waiting: 1, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null },
    ],
  },
  hold: null,
};
