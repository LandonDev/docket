import { useContext, useMemo, type ReactNode } from "react";
import type { Attachment } from "@server/shared/events";
import { goWords } from "@server/shared/runPlan";
import { draftField, saveComposerDraft, takeWrittenDraft } from "../../lib/composerDrafts";
import { registry } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import { failureReason } from "../../lib/threadActionFailure";
import { SessionActionsContext, type SessionActions } from "../../surfaces/threadChat";
import { PLAN_MOVED } from "../../surfaces/threads/master/runPlan/planWire";
import { rereadPlan, shownPlan } from "../../surfaces/threads/master/runPlan/usePlan";

/**
 * "Just go" (his answer 10, docs/agents/run-plan.md "The go"): his own message to a master that opens with the words
 * "just go" goes with the go, so the master's run plan starts without the card's Start. Only One Docket's composer
 * reads his words this way, and only his window's own send can carry it: the window sends `runPlan.sendGo`, which the
 * host takes only as his press (`hisPress`) and stamps on his stored row. The host reads words only to refuse a go
 * (`goWords`): a thread that writes "just go", a steer or a queued message from another thread starts nothing, and
 * neither does his Send of a draft a tool wrote (`noteWrittenDraft`), a quoted line or a forwarded block.
 *
 * Classic sends as it always has: this provider wraps One Docket's layout alone.
 */

/**
 * His message opens with "just go" as words of their own ("just go", "Just go.", "just go, builds on Opus") and holds
 * no one else's words: no quoted line, no forwarded block (`goWords`, the host's own rule).
 */
export const isJustGo = goWords;

export type GoSend = (sessionId: string, environmentId: string, text: string, attachments: Attachment[], rev?: number) => Promise<unknown>;

const sendGo: GoSend = (sessionId, environmentId, text, attachments, rev) => {
  const link = registry.link(environmentId);
  if (!link) return Promise.reject(new Error("its computer is out of reach"));
  return link.request("runPlan.sendGo", { sessionId, text, ...(attachments.length ? { attachments } : {}), ...(rev !== undefined ? { rev } : {}) });
};

/** What Send says while a master's message would carry a go. */
export const GO_SEND_WORDS = "Send and start the plan";
/** The same while no plan waits: the go starts the master's next proposal. */
export const GO_LATER_WORDS = "Send and start what it plans";
/** What the field says when the plan moved under his go: his words are back, nothing went. */
export const GO_MOVED_WORDS = "The plan changed. Look at it, then send again.";

/** The masters whose go is out, waiting for the host's answer: their Send turns busy. */
function goBusy() {
  const out = new Set<string>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const l of listeners) l();
  };
  return {
    has: (id: string) => out.has(id),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    add: (id: string) => {
      out.add(id);
      tell();
    },
    end: (id: string) => {
      out.delete(id);
      tell();
    },
  };
}

/** His words back in the field they left, with why: the mounted composer of that thread, else its kept draft. */
function giveBack(sessionId: string, text: string, attachments: Attachment[], reason: string): void {
  const draft = { segments: [{ text }], attachments };
  const field = draftField(sessionId);
  if (field) field.restore(draft, reason);
  else saveComposerDraft(sessionId, draft);
}

type GoDeps = {
  send?: GoSend;
  metaOf?: (id: string) => { isMaster?: boolean; environmentId: string } | null;
  /** The plan this window shows for a master: its rev goes with the go. */
  planOf?: (masterId: string) => { rev: number; waits: boolean } | null;
  giveBack?: typeof giveBack;
  reread?: (masterId: string) => void;
};

/**
 * The shell's own handlers with one change: a master's message that opens with "just go" is sent with the go, naming
 * the rev of the plan on his screen. Send says so first ("Send and start the plan") and turns busy until the host
 * answers; a refusal puts his words back in the field with why, and a plan that moved reads again. A message with Also
 * send to, a new pass, a pause or a compaction keeps its own road, as does every other thread.
 */
export function withGo(actions: SessionActions, deps: GoDeps = {}): SessionActions {
  const send = deps.send ?? sendGo;
  const metaOf = deps.metaOf ?? ((id: string) => sessionStore.metaOf(id));
  const planOf = deps.planOf ?? shownPlan;
  const back = deps.giveBack ?? giveBack;
  const reread = deps.reread ?? rereadPlan;
  const busy = goBusy();
  const goes = (sessionId: string, text: string): boolean => !!metaOf(sessionId)?.isMaster && isJustGo(text) && !sessionStore.isDraft(sessionId);
  return {
    ...actions,
    sendWords: (sessionId, text) => (goes(sessionId, text) ? (planOf(sessionId)?.waits === false ? GO_LATER_WORDS : GO_SEND_WORDS) : (actions.sendWords?.(sessionId, text) ?? null)),
    sendBusy: busy,
    onSubmit: (sessionId, text, attachments, options) => {
      // A draft a tool wrote into his composer is not his typing: its send never carries a go, whatever it says.
      const drafted = takeWrittenDraft(sessionId);
      const meta = metaOf(sessionId);
      const plain = !options?.alsoTo?.length && !options?.newPass && options?.intent !== "pause" && options?.intent !== "compact";
      if (drafted || !meta || !plain || !goes(sessionId, text)) return actions.onSubmit(sessionId, text, attachments, options);
      if (busy.has(sessionId)) return "a go is still on its way";
      const rev = planOf(sessionId)?.rev;
      busy.add(sessionId);
      void send(sessionId, meta.environmentId, text, attachments, rev).then(
        () => busy.end(sessionId),
        (error: unknown) => {
          busy.end(sessionId);
          const words = error instanceof Error ? error.message : String(error ?? "");
          if (words.trim().startsWith(PLAN_MOVED)) {
            reread(sessionId);
            back(sessionId, text, attachments, GO_MOVED_WORDS);
            return;
          }
          back(sessionId, text, attachments, `Not sent: ${failureReason(error) || "the go did not reach the master"}`);
        },
      );
    },
  };
}

export function GoActions({ children }: { children: ReactNode }) {
  const actions = useContext(SessionActionsContext);
  const value = useMemo(() => (actions ? withGo(actions) : null), [actions]);
  return <SessionActionsContext.Provider value={value}>{children}</SessionActionsContext.Provider>;
}
