// A8 (action rows): one action row in a group.
import { type Block } from "../../lib/session";
import type { OpenFileFn } from "../../lib/search";
import { EditRow } from "../EditRow";
import { splitEditCards } from "../editCards";
import { isEditBlock } from "../editModel";
import { isBatchSpawn, isFoldedStep, isThinkingBlock } from "../transcriptActivity";
import { isWaitCall, waitOutcomes } from "../agentSteps";
import { AgentStepRow, SpawnChildRow } from "../AgentSpawnRow";
import { inputOf } from "../../lib/toolDetails";
import { StatusMark, type ThreadState } from "../../components/ui/status";
import { ActionLine } from "./ActionLine";
import { NoticeLine } from "./NoticeLine";
import { StepRowContext } from "./stepLine";
import { SystemRow } from "./SystemRow";
import { ActivityThinkingRow } from "./ThinkingRow";
import { ApprovalCard } from "./ApprovalCard";
import { ActionRow, BODY_FRAME } from "./ActionRow";
import { useState } from "react";
import { Collapsible, CollapsibleContent } from "../../components/ui/collapsible";
import { dayTime, minuteAge } from "../../lib/duration";
import type { TaskLog } from "@server/shared/contract";
import { taskLog } from "../../lib/tcserver/commands";
import { ToolOutputLines } from "../ToolDetails";
import { useTranscriptSession } from "../transcriptSession";
import type { ApprovalHandler } from "./types";

/**
 * One step of the agent's work, a tool call, a thought or a step the host
 * wrote (a report, a gate, a finished task): each file an edit changed as
 * its own edit row, each child a batch spawn made and each agent a wait
 * returned on as its own agent row, any other call as one action row, a
 * host step as the line it draws on its own. Every row looks the same wherever the group
 * puts it.
 */
export function ActivityRow({
  block,
  cwd,
  onApproval,
  onOpenFile,
  onOpenDiff,
}: {
  block: Block;
  cwd?: string;
  /** The group is open by hand (a thought's entry draws the same either way, since it shows only then). */
  expanded?: boolean;
  /** The turn is live; a row speaks in its own call's tense either way. */
  live?: boolean;
  onApproval?: ApprovalHandler;
  onOpenFile?: OpenFileFn;
  onOpenDiff?: (path: string) => void;
}) {
  if (isFoldedStep(block)) {
    if (block.task) return <TaskStepRow task={block.task} />;
    // A host step reads verb then target, as a call does (stepLine.ts).
    return (
      <StepRowContext.Provider value>
        {block.backgroundCheck ? (
          <NoticeLine lead="Checked background tasks" />
        ) : (
          <SystemRow block={block} cwd={cwd} onOpenFile={onOpenFile} />
        )}
      </StepRowContext.Provider>
    );
  }
  if (isThinkingBlock(block)) {
    return (
      <ActivityThinkingRow block={block} cwd={cwd} onOpenFile={onOpenFile} />
    );
  }
  // An edit, waiting or not, is one row per file; one approval card under them all.
  if (isEditBlock(block) && !block.question) {
    const { cards, internal } = splitEditCards(block);
    return (
      <>
        {cards.map((card) => (
          <EditRow key={card.id} block={card} cwd={cwd} onOpenFile={onOpenDiff ?? onOpenFile} />
        ))}
        {internal ? <ActionRow block={internal} cwd={cwd} onOpenFile={onOpenFile} approval={false} /> : null}
        <ApprovalCard block={block} onApproval={onApproval} />
      </>
    );
  }
  // A wait is no row of its own: each agent it returned on is a step.
  if (isWaitCall(block)) {
    return (
      <div data-block={block.id} className="flex min-w-0 flex-col">
        {waitOutcomes(block).map((o) => (
          <AgentStepRow key={o.id} id={o.id} status={o.status} />
        ))}
      </div>
    );
  }
  // A batch spawn is one row per child once the host stamped them, as an edit is one row per file.
  const spawned = block.tool?.spawned ?? [];
  if (isBatchSpawn(block) && spawned.length > 0 && !block.approval) {
    const input = inputOf(block);
    const entries = Array.isArray(input.agents) ? (input.agents as { title?: unknown; task?: unknown }[]) : [];
    const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
    return (
      <div data-block={block.id} className="flex min-w-0 flex-col">
        {spawned.map((id, i) => (
          <SpawnChildRow key={id} id={id} inputTitle={str(entries[i]?.title)} task={str(entries[i]?.task) ?? str(input.task)} />
        ))}
      </div>
    );
  }
  return <ActionRow block={block} cwd={cwd} onApproval={onApproval} onOpenFile={onOpenFile} />;
}

const TASK_STEP: Record<NonNullable<Block["task"]>["status"], { state: ThreadState; verb: string }> = {
  completed: { state: "done", verb: "Task finished" },
  failed: { state: "failed", verb: "Task failed" },
  stopped: { state: "stopped", verb: "Task stopped" },
};

/** A read of a settled task's output this slow says "Loading"; a quicker one shows nothing before its text. */
const SLOW_READ_MS = 300;

/** The most of a settled task's output its row shows: the end of it, where the result is. */
const TASK_OUTPUT_KEEP = 64 * 1024;

/**
 * A background task that settled: its state's glyph, what happened, the
 * model's label, and how long it ran once that is a minute or more
 * ("Task finished Run the commit-tier gate 22m"). It opens onto what the
 * task printed, read once from the host when first opened (the log its
 * command wrote to, else the file the CLI kept of it, both of which outlive
 * the task; when the log is gone or empty, its own output): the record of
 * the run is one press away for as long as a file is there, and "Its output
 * is gone" after. A log is shown as itself: its name and when it was last
 * written stand over its text, since a later run may have written it since. A read that failed says so and is tried again at the next
 * press. The output is muted whatever the end: the mark already says a
 * failure, and a page of red says nothing more.
 */
export function TaskStepRow({ task, read = taskLog }: { task: NonNullable<Block["task"]>; read?: typeof taskLog }) {
  const { state, verb } = TASK_STEP[task.status];
  const sessionId = useTranscriptSession();
  const [open, setOpen] = useState(false);
  // undefined: not asked yet; null: asked, and there is nothing to show; false: the read failed, and the next
  // press asks again.
  const [output, setOutput] = useState<{ text: string; name?: string; at?: number } | null | false | undefined>(undefined);
  // A read that takes long enough to notice says so in plain words; a quick one (a local file) shows nothing first.
  const [slow, setSlow] = useState(false);
  const ran = task.ranMs !== undefined && task.ranMs >= 60_000 ? minuteAge(task.ranMs) : undefined;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next || !sessionId || (output !== undefined && output !== false)) return;
    setOutput(undefined);
    setSlow(false);
    const waited = window.setTimeout(() => setSlow(true), SLOW_READ_MS);
    const said = (log: TaskLog): boolean => log.source !== "none" && !!log.data.trim();
    // The place the host itself would open first: the log its command wrote to when that is still this run's, else
    // its own output; when that says nothing, its own.
    read(sessionId, task.id, undefined, "first")
      .then((log) => (said(log) ? log : read(sessionId, task.id)))
      .then(
        (log) => setOutput(said(log) ? { text: log.data.slice(-TASK_OUTPUT_KEEP), name: log.name, at: log.lastAt } : null),
        () => setOutput(false),
      )
      .finally(() => window.clearTimeout(waited));
  };
  // The body opens once there is something to show (the output, or "Loading" for a slow read), so its box grows once.
  const shown = open && (output !== undefined || slow);
  return (
    <div className="flex min-w-0 flex-col">
      <ActionLine
        glyph={<StatusMark state={state} word={false} className="me-1" />}
        verb={verb}
        object={task.label}
        title={task.label}
        tally={ran}
        label={ran ? `${verb} ${task.label}, ${ran}` : `${verb} ${task.label}`}
        open={sessionId ? open : undefined}
        onToggle={sessionId ? toggle : undefined}
      />
      {sessionId ? (
        <Collapsible open={shown}>
          <CollapsibleContent>
            <div className="pb-2 in-data-[table]:pb-0">
              <div data-row-body className={BODY_FRAME}>
                {output === undefined ? (
                  <p role="status" className="min-h-5 text-xs leading-5 text-muted-foreground">
                    {slow ? "Loading" : null}
                  </p>
                ) : output === false ? (
                  <p className="text-xs text-muted-foreground">Couldn't read its output</p>
                ) : output === null ? (
                  <p className="text-xs text-muted-foreground">Its output is gone</p>
                ) : (
                  <>
                    {output.name ? (
                      <p data-slot="task-source" className="truncate text-xs text-muted-foreground">
                        {output.at !== undefined ? `${output.name}, written ${dayTime(output.at)}` : output.name}
                      </p>
                    ) : null}
                    <div className={output.name ? undefined : "-mt-2"}>
                      <ToolOutputLines text={output.text} error={false} />
                    </div>
                  </>
                )}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
