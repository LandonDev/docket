import { useEffect, useState } from "react";
import type { RunAnswer, RunHold, RunsAnswer } from "@shared/contract-modelTests";
import { ATTEMPT_LIVE, seatKey, type TestTask } from "@shared/modelTests";
import { Loaded } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { clockTime } from "../../../lib/duration";
import { modelMarkName } from "../../../surfaces/threads/ModelMark";
import { ModelName } from "./parts";
import { ask, stopRun } from "./store";

/**
 * The runs at work. A run's tests and its models are two lists: each test
 * with how many of its attempts are done, each model with how many of its
 * tests it has done. No row pairs a test with a model, so nothing here can
 * tell him later which letter was whose.
 */
export function Running({ runs, tasks, where }: { runs: RunsAnswer["runs"]; tasks: readonly TestTask[]; where: (task: TestTask) => string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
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
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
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
          disabled={stopping}
          onClick={() => {
            setStopping(true);
            void stopRun(runId).finally(() => setStopping(false));
          }}
        >
          Stop
        </Button>
      </div>
      <Loaded data={answer} sample={SAMPLE} label="Loading the run" failed={failed && !answer ? <p className="m-0 mt-3 text-muted-foreground">This run could not be read.</p> : null}>
        {(a) => <RunLists answer={a} tasks={tasks} where={where} />}
      </Loaded>
    </section>
  );
}

function HoldLine({ answer }: { answer: RunAnswer }) {
  const { progress, hold } = answer;
  const left = progress.minutesLeft !== null ? `, about ${minutes(progress.minutesLeft)} left` : "";
  const detail = `${progress.done} of ${progress.total} done${left}`;
  if (!hold) return <StatusMark state="working" still={progress.live === 0} className="text-xs" detail={detail} />;
  return <StatusMark state="queued" word="Waiting" className="text-xs" detail={holdWords(hold, answer)} />;
}

export function holdWords(hold: RunHold, answer: Pick<RunAnswer, "run">): string {
  switch (hold.why) {
    case "at-once":
      return "As many at once as you allow";
    case "real-work":
      return "Real threads go first";
    case "no-slot":
      return "No free slot on the box";
    case "memory":
      return "The box is short of memory";
    case "room": {
      const seats = answer.run.lineup.filter((s) => hold.seats?.includes(seatKey(s))).map((s) => modelMarkName(s.provider, s.model));
      const back = hold.opensAt ? `, back ${clockTime(hold.opensAt)}` : "";
      return `${seats.join(", ") || "Every model"} out of room${back}`;
    }
  }
}

const minutes = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} hr`);

function RunLists({ answer, tasks, where }: { answer: RunAnswer; tasks: readonly TestTask[]; where: (task: TestTask) => string }) {
  const byTask = new Map<string, RunAnswer["attempts"]>();
  for (const a of answer.attempts) byTask.set(a.taskId, [...(byTask.get(a.taskId) ?? []), a]);
  return (
    <div className="mt-4 flex flex-col gap-6">
      <div className="flex flex-col">
        <h3 className="m-0 mb-1 text-xs font-medium text-muted-foreground">Tests</h3>
        {answer.run.taskIds.map((id) => {
          const task = tasks.find((t) => t.id === id);
          const list = byTask.get(id) ?? [];
          const done = list.filter((a) => a.state === "done" || a.state === "failed" || a.state === "stopped").length;
          const live = list.filter((a) => ATTEMPT_LIVE.has(a.state)).length;
          const unfinished = list.filter((a) => a.state === "failed").length;
          return (
            <div key={id} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-2 first:border-t-0">
              <span className="min-w-0">
                <span className="block truncate font-medium">{task?.title ?? "A test since removed"}</span>
                {task ? <span className="block truncate text-xs text-muted-foreground">{where(task)}</span> : null}
              </span>
              <span className="flex flex-col items-end text-xs tabular-nums">
                <span className="text-foreground">
                  {done} of {list.length}
                </span>
                <span className="text-muted-foreground">{unfinished ? <span className="text-destructive">{unfinished} did not finish</span> : live ? `${live} at work` : " "}</span>
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col">
        <h3 className="m-0 mb-1 text-xs font-medium text-muted-foreground">Models</h3>
        {answer.progress.seats.map((s) => (
          <div key={seatKey(s.seat)} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-2 first:border-t-0">
            <ModelName provider={s.seat.provider} model={s.seat.model} />
            <span className="flex flex-col items-end text-xs tabular-nums">
              <span className="text-foreground">
                {s.done + s.failed} of {s.total}
              </span>
              <span className="text-muted-foreground">{s.roomUsed !== null ? `${Math.round(s.roomUsed * 100)}% of its room used` : " "}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** What a run looks like while it is read: its bones are drawn from this. */
const SAMPLE: RunAnswer = {
  run: { id: "s", title: "Run", taskIds: ["a", "b"], lineup: [], settings: { atOnce: 3, yields: true, share: 0.5, minutes: null }, state: "running", skipped: [], roomAtStart: {}, createdAt: 0, endedAt: null },
  attempts: [],
  progress: {
    total: 6,
    done: 2,
    failed: 0,
    live: 1,
    waiting: 3,
    minutesLeft: null,
    seats: [
      { seat: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, total: 2, done: 1, failed: 0, live: 1, waiting: 0, workedMs: null, tokens: 0, roomUsed: null, roomAtThisRate: null },
      { seat: { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" }, total: 2, done: 1, failed: 0, live: 0, waiting: 1, workedMs: null, tokens: 0, roomUsed: null, roomAtThisRate: null },
    ],
  },
  hold: null,
};
