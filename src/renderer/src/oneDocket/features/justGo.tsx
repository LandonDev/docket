import { useContext, useMemo, type ReactNode } from "react";
import type { Attachment } from "@server/shared/events";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import { failureReason } from "../../lib/threadActionFailure";
import { SessionActionsContext, type SessionActions } from "../../surfaces/threadChat";

/**
 * "Just go" (his answer 10, docs/agents/run-plan.md "The go"): his own message to a master that opens with the words
 * "just go" goes with the go, so the master's run plan starts without the card's Start. Only One Docket's composer
 * reads his words this way, and only his window's own send can carry it: the window sends `runPlan.sendGo`, which the
 * host takes only as his press (`hisPress`) and stamps on his stored row. The host never reads words, so a thread
 * that writes "just go", a steer from another thread or a queued message of a thread starts nothing.
 *
 * Classic sends as it always has: this provider wraps One Docket's layout alone.
 */

/** His message opens with "just go" as words of their own: "just go", "Just go.", "just go, builds on Opus". */
export function isJustGo(text: string): boolean {
  return /^\s*just\s+go(?=$|[\s.,!;:)—–-])/i.test(text);
}

export type GoSend = (sessionId: string, environmentId: string, text: string, attachments: Attachment[]) => Promise<unknown>;

const sendGo: GoSend = (sessionId, environmentId, text, attachments) => {
  const link = registry.link(environmentId);
  if (!link) return Promise.reject(new Error("its computer is out of reach"));
  return link.request("runPlan.sendGo", { sessionId, text, ...(attachments.length ? { attachments } : {}) });
};

/**
 * The shell's own handlers with one change: a master's message that opens with "just go" is sent with the go. A
 * message with Also send to, a new pass, a pause or a compaction keeps its own road, as does every other thread.
 */
export function withGo(actions: SessionActions, send: GoSend = sendGo, metaOf = (id: string) => sessionStore.metaOf(id)): SessionActions {
  return {
    ...actions,
    onSubmit: (sessionId, text, attachments, options) => {
      const meta = metaOf(sessionId);
      const plain = !options?.alsoTo?.length && !options?.newPass && options?.intent !== "pause" && options?.intent !== "compact";
      if (!meta?.isMaster || !plain || !isJustGo(text) || sessionStore.isDraft(sessionId)) return actions.onSubmit(sessionId, text, attachments, options);
      void send(sessionId, meta.environmentId, text, attachments).catch((error: unknown) => {
        void loadToast().then((toast) => toast.error(`Not sent: ${failureReason(error) || "the go did not reach the master"}`));
      });
    },
  };
}

export function GoActions({ children }: { children: ReactNode }) {
  const actions = useContext(SessionActionsContext);
  const value = useMemo(() => (actions ? withGo(actions) : null), [actions]);
  return <SessionActionsContext.Provider value={value}>{children}</SessionActionsContext.Provider>;
}
