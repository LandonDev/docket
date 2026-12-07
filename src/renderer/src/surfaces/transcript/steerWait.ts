// What a steer the model has not read is behind, pure (UserMessage's SteerLine draws it).
import { isExecuteTool } from "../../lib/harness/preview";
import type { Block } from "../../lib/session";
import { shortName } from "../../lib/toolPhrase";
import { isWaitCall } from "../agentSteps";
import { isToolBlock, needsAnswer, needsApproval, toolCallState } from "../transcriptActivity";

/**
 * What the thread is in the middle of while a steer waits at `sent`: a card
 * of the person's own (nothing is read until they answer it), a compaction,
 * or the calls in flight, whose return is when the harness reads its input.
 * `since` is when that began (a card has none: the wait is theirs).
 */
export type SteerWait =
  | { on: "card"; card: "question" | "approval" }
  | { on: "compacting"; since?: number }
  | { on: "call"; what: SteerCall; since?: number };

/** The call a steer waits behind, as the line names it. */
export type SteerCall = "gate" | "merge" | "command" | "subagent" | "step" | "steps";

/** How far back the open turn is read: a call older than this many rows is not found, and the line says Sent alone. */
const REACH = 3000;

const NAMED: Record<string, SteerCall> = { batch_gate: "gate", merge_branch: "merge", Agent: "subagent", Task: "subagent" };

function callOf(block: Block): SteerCall {
  const named = NAMED[shortName(block.tool?.name ?? "")];
  if (named) return named;
  return isExecuteTool(block.tool?.kind, block.text || block.tool?.title) ? "command" : "step";
}

/**
 * Read from the thread's end: only the open turn holds a card that waits or
 * a call still running (a settled turn's are closed by the fold). A card
 * wins, then a compaction, then the calls: one by its kind, several as
 * "these steps" counted from the oldest. A wait on agents is no wait for a
 * steer (it returns on one), and a subagent's own steps are inside its call.
 * Null when nothing is in flight: the model reads the steer at its next request.
 */
export function steerWaitOf(blocks: readonly Block[]): SteerWait | null {
  const calls: Block[] = [];
  let compacting: Block | undefined;
  const floor = Math.max(0, blocks.length - REACH);
  for (let i = blocks.length - 1; i >= floor; i--) {
    const block = blocks[i];
    // The message that opened the turn: nothing before it is in flight.
    if (block.role === "user" && !block.steerId && !block.pending) break;
    if (needsAnswer(block)) return { on: "card", card: "question" };
    if (needsApproval(block)) return { on: "card", card: "approval" };
    if (block.compaction?.phase === "start") compacting ??= block;
    if (!isToolBlock(block) || block.tool?.parentCallId || isWaitCall(block)) continue;
    if (toolCallState(block) === "pending") calls.push(block);
  }
  if (compacting) return { on: "compacting", since: compacting.compaction?.startedAt ?? compacting.ts };
  if (calls.length === 0) return null;
  // Read backwards, so the last pushed is the oldest.
  const since = calls[calls.length - 1].ts;
  return { on: "call", what: calls.length > 1 ? "steps" : callOf(calls[0]), since };
}

const AFTER: Record<SteerCall, string> = {
  gate: "the gate",
  merge: "the merge",
  command: "this command",
  subagent: "its subagent",
  step: "this step",
  steps: "these steps",
};

/** The line under the bubble in the word Sent's place: what the steer is behind, never when it will be read. */
export function steerWaitWords(wait: SteerWait): string {
  if (wait.on === "card") return wait.card === "question" ? "Answer the question above first" : "Allow or deny the step above first";
  if (wait.on === "compacting") return "Reads this after compacting";
  return `Reads this after ${AFTER[wait.what]}`;
}
