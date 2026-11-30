import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { subagentPort } from "../lib/subagentPort";
import { sessionStore, usePendingApprovals, useSessionMeta } from "../lib/tcserver/store";
import { setFolded } from "../work/canvas/store";
import { useToastSync } from "./toastSync";

/*
 * Rides the thread banners' chunk (surfaces/chunks.ts `threadBannersChunk`, chrome/ThreadBanners.tsx re-exports it), so
 * the first paint holds none of it.
 */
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
 * Open sends that subagent Back to the card, the thread's conversation unfolded. An approval has its own toast; the Needs you banner leaves this one out.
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
        // Back to the thread, and its conversation unfolded (or laid over the file in a narrow pane), so the card shows.
        action: {
          label: "Open",
          onClick: () => {
            open.current(notice.root);
            setFolded(notice.root, false);
          },
        },
      });
    },
    (notice) => JSON.stringify([notice.title, notice.question]),
  );
  return null;
}
