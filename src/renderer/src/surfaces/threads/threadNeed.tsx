// What a thread waits on him for, by one rule wherever it is said: the line above its composer (WorkingStrip.tsx) and,
// in a layout that binds one, the top of its pane (`needLinePort.adds.Top`).
import type { ReactNode } from "react";
import { pendingApprovalIndex, type Session } from "../../lib/session";
import { hasPendingQuestion, threadStatus } from "../../lib/threadStripModel";
import { subagentPort } from "../../lib/subagentPort";
import { useAskNeed, useHoldsSend, useOwnNeed, type AskNeed } from "../../lib/threads/agents";
import { ownAskWords } from "../../lib/threads/askNeed";
import { needLinePort, type LineNeed, type OwnNeed } from "../../lib/threads/needLinePort";
import { SIGN_IN_WAITS, signInNeed, useSignInNeed } from "../../lib/threads/signInNeed";
import { workHeadChunk } from "../chunks";
import { useOpenAgentDetail } from "../agentDetailContext";
import { goToFailure, goToQuestion } from "../transcript/goToCard";
import { NeedLine, type NeedPress } from "./NeedLine";

/** The waiting sends of a thread's tree, named with their one press (transcript/HeldNeed.tsx); it rides the head's chunk,
 *  asked for only while this thread's tree holds one (`useHoldsSend`, read in the main bundle), so a thread that holds
 *  none loads nothing of Work. */
const HeldNeed = workHeadChunk.surface("HeldNeed", null, () => null);
/** The sheet that press opens, held by whoever draws the line so a turn starting or ending under it leaves it open. */
export const HeldNeedSheet = workHeadChunk.surface("HeldNeedSheet", null, () => null);

/** The thread's state as its strip says it: a busy session whose row has not caught up still works, a send just
 *  made over a failure or a stop included (its click stamped sentAt). */
export function stripStatusOf(session: Session) {
  const raw = session.status ?? (session.busy ? "running" : "idle");
  const status =
    session.busy &&
    (raw === "idle" || raw === "done" || ((raw === "error" || raw === "stopped") && session.sentAt != null))
      ? "running"
      : raw;
  const shown = threadStatus({
    status,
    // A paused subagent pauses the root's row, as on its chip; Continue resumes the tree.
    // A subagent carries its root's flags too, and keeps its own row.
    treeHasPaused: !session.parentId && session.treeHasPaused,
    treeCanContinue: !session.parentId && session.treeCanContinue,
    activity: session.activity,
    statusDetail: session.statusDetail,
    tasks: session.tasks,
    background: session.background,
    busyWith: session.busyWith,
    // Why the turn failed, for the need line: a failed state draws no row of its own here.
    failure: session.failure?.summary,
  });
  return { status, shown };
}

export type ThreadNeed = {
  /** Its own need, named only while its strip draws that state: the record can run a push ahead of it. */
  own: OwnNeed | null;
  ask: AskNeed | null;
  sends: boolean;
  /** a sign-in of its page waits on his card (lib/threads/signInNeed.ts): said first */
  signIn: boolean;
  /** Its own need's targets, for a Clear. */
  mine: readonly LineNeed[];
  /** A Clear for these needs, or nothing in a layout without one. */
  clearOf: (needs: readonly LineNeed[]) => ReactNode;
  /** The line: its own question or failure, else an agent's ask, else the tree's waiting sends, else a Clear of
   *  `also` alone. `turn` is the quiet button form a turn's row holds. */
  line: (turn: boolean, also: readonly LineNeed[]) => ReactNode;
};

const itself = (from: HTMLElement): HTMLElement => from;

/**
 * What the thread waits on him for, read only while `on`. `detail` is its strip's words for a failure; `bare`, a
 * thread with no rows, whose failure has no card to show; `at` finds the card a Show names from the press (the top
 * of the pane sits outside every transcript); `onOpenSends` opens a waiting send's sheet.
 */
export function useThreadNeed({
  session,
  state,
  detail,
  on,
  bare,
  axis,
  onOpenSession,
  onOpenSends,
  at = itself,
}: {
  session: Session;
  state: string;
  detail: string | null | undefined;
  on: boolean;
  bare: boolean;
  axis: string;
  onOpenSession?: (sessionId: string) => void;
  onOpenSends: (key: string) => void;
  at?: (from: HTMLElement) => HTMLElement;
}): ThreadNeed {
  const id = on ? session.id : null;
  const ask = useAskNeed(id);
  const sends = useHoldsSend(id);
  const signIn = useSignInNeed(id);
  const ownNeed = useOwnNeed(id);
  const openDetail = useOpenAgentDetail();
  const Clear = needLinePort.adds?.Clear;
  const named = !!needLinePort.adds;
  const own = ownNeed === "asks" ? (state === "waiting" ? ownNeed : null) : ownNeed === state ? ownNeed : null;
  const mine: readonly LineNeed[] = own ? [{ sessionId: session.id }] : [];
  // Which card it waits on, read from the transcript: the record of a wait often names neither.
  const card = own !== "asks" ? null : hasPendingQuestion(session.blocks) ? "question" : pendingApprovalIndex(session.blocks) >= 0 ? "approval" : null;
  const clearOf = (needs: readonly LineNeed[]): ReactNode =>
    Clear && needs.length > 0 ? <Clear needs={needs} title={session.title || "this thread"} /> : undefined;
  const show = (go: NeedPress): NeedPress => (from, keyboard) => go(at(from), keyboard);
  const line = (turn: boolean, also: readonly LineNeed[]): ReactNode =>
    signIn ? (
      // a sign-in waiting on his card for this thread's page: the first thing the line says, since it waits on him
      <NeedLine
        tone="asks"
        words={SIGN_IN_WAITS}
        label="Show the sign-in"
        press="Show"
        onOpen={() => signInNeed.show?.(session.id)}
        turn={turn}
        named={named}
        axis={axis}
      />
    ) : own === "asks" ? (
      <NeedLine
        tone="asks"
        words={ownAskWords(session, card)}
        label="Show what it waits on"
        press="Show"
        onOpen={show(goToQuestion)}
        turn={turn}
        named={named}
        axis={axis}
        clear={clearOf(mine)}
      />
    ) : own === "failed" ? (
      turn ? null : (
        <NeedLine
          tone="ended"
          words={detail ?? ""}
          label="Show the failure"
          press="Show"
          onOpen={bare ? undefined : show(goToFailure)}
          named={named}
          axis={axis}
          clear={clearOf(mine)}
        />
      )
    ) : ask ? (
      <NeedLine
        tone="asks"
        words={ask.words}
        label="Open the agent that waits"
        onOpen={() => subagentPort.openChild(ask.ids[0], openDetail ?? onOpenSession)}
        turn={turn}
        named={named}
        axis={axis}
        clear={clearOf([...also, ...ask.ids.map((sessionId) => ({ sessionId }))])}
      />
    ) : sends ? (
      <HeldNeed sessionId={session.id} axis={axis} turn={turn} onOpen={onOpenSends} also={also} />
    ) : (
      clearOf(also)
    );
  return { own, ask, sends, signIn, mine, clearOf, line };
}
