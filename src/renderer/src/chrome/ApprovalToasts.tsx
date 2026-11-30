import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Button } from "@renderer/components/ui/button";
import type { ApprovalDecision } from "../lib/harness";
import type { ApprovalToastNotice } from "../lib/approvalToast";
// Loaded for its side effect: it gives the store the builder its pending-approval index reads.
import "../lib/approvalToast";
import { seatedSession, subscribeToastAnchor } from "../lib/toastAnchor";
import { useToastSync } from "./toastSync";
import { HeldTip } from "../components/heldTip";
import { hostsHeld } from "./hostOffline";
import { TOAST_ACTION, TOAST_CANCEL } from "../components/ui/toaster";
import { registry, useEnvironmentStatuses } from "../lib/connection";
import { useGraceEnd } from "../lib/connection/degraded";
import { approveElsewhere, linkMay } from "../lib/linkMayCore";
import { sessionStore, usePendingApprovals, useSessionMeta } from "../lib/tcserver/store";
import { subagentPort } from "../lib/subagentPort";

type Notice = ApprovalToastNotice;

type Props = {
  notices: Notice[];
  onFocusSession: (sessionId: string) => void;
  onApproval: (
    sessionId: string,
    requestId: string | number,
    decision: ApprovalDecision,
  ) => void;
};

/** A key that may not approve draws no presses: these words, who can answer, stand in their place (as the card's). */
export function approvalElsewhere(environmentId: string | undefined): string | null {
  if (!environmentId || linkMay(environmentId, "session.approve")) return null;
  return approveElsewhere(registry.environment(environmentId)?.name ?? environmentId);
}

/** Toasts for approvals pending in threads not on screen. The thread on
 *  screen is the one whose footer holds the toast stack (focused pane, shown
 *  tab, no page over the board): its card asks there, wherever the focus is.
 *  Subscribes to the store itself so App does not re-render per push. */
export function HiddenApprovalToasts(rest: Omit<Props, "notices">) {
  const onScreen = useSyncExternalStore(subscribeToastAnchor, seatedSession, () => null);
  const pending = usePendingApprovals();
  // One subscription to every host's link: a toast whose thread's host is away holds its presses (D5, edges-04).
  const statuses = useEnvironmentStatuses();
  // A drop holds the pair only past the link's grace, as the composer's line: the toasts read again when it ends.
  const graceEnded = useGraceEnd([...pending.values()].map((notice) => sessionStore.environmentOf(notice.sessionId)));
  const notices = useMemo(
    () =>
      [...pending.values()]
        .filter((notice) => notice.sessionId !== onScreen)
        .map((notice) => {
          const environmentId = sessionStore.environmentOf(notice.sessionId);
          const elsewhere = approvalElsewhere(environmentId);
          return { ...notice, elsewhere, held: elsewhere ? null : hostsHeld(environmentId ? [environmentId] : []) };
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statuses and the grace's end are the cues to read the links again
    [pending, onScreen, statuses, graceEnded],
  );
  return <ApprovalToasts notices={notices} {...rest} />;
}

/** One sonner toast per pending approval, held until it is answered: the
 *  thread's title opens it, Allow and Deny (Run now and Skip for a computer
 *  step waiting for the Mac) answer it. */
export function ApprovalToasts({ notices, onFocusSession, onApproval }: Props) {
  const actions = useRef({ onFocusSession, onApproval });
  actions.current = { onFocusSession, onApproval };
  useToastSync(
    notices,
    (notice) => `approval:${notice.sessionId}:${notice.requestId}`,
    (toast, { sessionId, title, label, requestId, choices, held, elsewhere }, id) => {
      const runSkip = choices === "run-skip";
      const allow = runSkip ? "Run now" : "Allow";
      const deny = runSkip ? "Skip" : "Deny";
      toast.warning(
        // A toast is one line: the title shrinks inside the text column and ends in an ellipsis before the pair.
        <Button variant="link" data-approval-title className="h-auto min-w-0 max-w-full shrink justify-start p-0 font-medium" onClick={() => actions.current.onFocusSession(sessionId)}>
          <span className="truncate">{title}</span>
        </Button>,
        {
          id,
          // A key that may not approve: no pair; under the ask, the words who can answer (the card's own).
          description: elsewhere ? (
            <>
              {label}
              <span data-approve-elsewhere className="block">{elsewhere}</span>
            </>
          ) : label,
          duration: Infinity,
          ...(elsewhere
            ? { cancel: undefined, action: undefined }
            : held
            ? {
                // Held: the same pair, disabled, one tooltip the host's state; the toast stays until it is answered.
                // sonner merges an update into the toast it replaces, so the live pair's cancel is cleared by name.
                cancel: undefined,
                action: (
                  <HeldTip held={held}>
                    <span data-held-approval className="ms-auto flex shrink-0 items-center gap-2">
                      <button type="button" disabled className={TOAST_CANCEL}>{deny}</button>
                      <button type="button" disabled className={TOAST_ACTION}>{allow}</button>
                    </span>
                  </HeldTip>
                ),
              }
            : {
                action: { label: allow, onClick: () => actions.current.onApproval(sessionId, requestId, "allow") },
                cancel: { label: deny, onClick: () => actions.current.onApproval(sessionId, requestId, "deny") },
              }),
        },
      );
    },
    (notice) => JSON.stringify([notice.title, notice.label, notice.choices ?? null, notice.held ?? null, notice.elsewhere ?? null]),
  );
  return null;
}

/** The question a thread waits on, in one line: the newest question card not yet answered. */
function waitingQuestion(sessionId: string): string {
  const blocks = sessionStore.get(sessionId)?.blocks ?? [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const question = blocks[i]?.question;
    if (question && question.answers === undefined) return question.questions[0]?.question ?? "";
  }
  return "";
}

/**
 * A thread's own question while a Work subagent shows in its chat place (docs/DESIGN.md "A subagent in a Work thread",
 * Asks): its card is hidden under the subagent, wide or folded, so one toast says it, keyed to the shown subagent, and
 * Open sends that subagent Back to the card. An approval has its own toast; the Needs you banner leaves this one out.
 */
export function HiddenQuestionToast({ activeSessionId, onOpen }: { activeSessionId: string | undefined; onOpen: (sessionId: string) => void }) {
  const root = activeSessionId ?? null;
  const child = useSyncExternalStore(subagentPort.subscribe, () => (root ? (subagentPort.shownOf(root)?.id ?? null) : null));
  const meta = useSessionMeta(child ? root : null);
  const approvals = usePendingApprovals();
  const asks = !!root && !!child && meta?.status === "waiting" && !approvals.has(root);
  const title = meta?.title ?? "";
  const notices = useMemo(() => (asks && root && child ? [{ root, child, title, question: waitingQuestion(root) }] : []), [asks, root, child, title]);
  const open = useRef(onOpen);
  useEffect(() => {
    open.current = onOpen;
  });
  useToastSync(
    notices,
    (notice) => `question:${notice.root}:${notice.child}`,
    (toast, notice, id) => {
      toast.warning(notice.title, {
        id,
        description: notice.question || undefined,
        duration: Infinity,
        action: { label: "Open", onClick: () => open.current(notice.root) },
      });
    },
    (notice) => JSON.stringify([notice.title, notice.question]),
  );
  return null;
}
