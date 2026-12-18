import { masterRunning, subsOf, type MastersState } from "@shared/mastersRules";
import { statusText } from "../../../components/ui/status";
import { displayStatus } from "../displayStatus";
import { duration } from "../../../lib/format";
import { useSyncExternalStore } from "react";
import { masterFeed } from "../../../lib/masters";
import { modelLabel } from "../../../lib/threads/agents";
import { turnElapsed } from "../../../lib/turnClock";
import { THREAD_LABELS } from "../../../surfaces/threads/threadTypes";
import type { Chat } from "./chats";

type Masters = MastersState["masters"];
type Shown = Pick<Chat, "key" | "meta" | "ref" | "environmentId">;

// A master at rest over a batch at work reads running, as its row does (`masterRunning`). The feed names a host by
// its link, as the activity rows do; `ref.host` is the wire host, which differs for a far link.
export function mastersAtWork(chats: readonly Shown[], masters: Masters): string {
  if (!chats.some((chat) => chat.meta?.isMaster)) return "";
  const subs = subsOf(masters.map((m) => m.brief));
  return chats
    .filter(({ meta, ref, environmentId }) => {
      if (!meta?.isMaster) return false;
      const brief = masters.find((m) => (m.hostId === environmentId || m.hostId === ref.host) && m.brief.id === meta.id)?.brief;
      return masterRunning(meta.status, brief, subs);
    })
    .map((chat) => chat.key + "\n")
    .join("");
}

/** Which of `chats` are masters reading running, as one string: a list re-renders when one of its own masters
 * starts or stops reading running, not at every push of the feed, and never for a list with no master. */
export function useMastersAtWork(chats: readonly Shown[]): string {
  return useSyncExternalStore(masterFeed.subscribe, () => mastersAtWork(chats, masterFeed.getSnapshot().masters));
}

export function shownStatus(chat: Shown, atWork: string): NonNullable<Chat["meta"]>["status"] | undefined {
  return chat.meta?.isMaster && atWork.split("\n").includes(chat.key) ? "running" : chat.meta?.status;
}

export function chatStatus(chat: Chat, atWork = "") {
  const { meta } = chat;
  return meta && displayStatus({ ...meta, status: shownStatus(chat, atWork)!, failure: meta.failure?.summary });
}

export function details(chat: Chat, atWork: string) {
  const { meta, offline } = chat;
  const elapsed = meta && !offline && meta.busySince != null ? turnElapsed({ ...meta, blocks: [] }, Date.now()) : null;
  const kind = meta?.isMaster ? "Master" : (THREAD_LABELS[meta?.threadType ?? "chat"] ?? "Chat");
  const model = meta && modelLabel(meta.provider, meta.model);
  const mark = chatStatus(chat, atWork);
  const status = mark ? statusText(mark.state, mark.detail) : "Draft";
  return [kind, model, offline && "Offline", elapsed === null ? status : status + " for " + duration(elapsed)]
    .filter(Boolean)
    .join(", ");
}
