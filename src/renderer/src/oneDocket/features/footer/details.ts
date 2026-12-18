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

/** The masters a footer list reads, heard again whenever the feed changes, so a master's status follows its batch. */
export const useFooterMasters = (): Masters => useSyncExternalStore(masterFeed.subscribe, masterFeed.getSnapshot).masters;

// A master at rest over a batch at work reads running, as its row does (`masterRunning`). The feed names a host by
// its link, as the activity rows do; `ref.host` is the wire host, which differs for a far link.
export function shownStatus({ meta, ref, environmentId }: Pick<Chat, "meta" | "ref" | "environmentId">, masters: Masters): NonNullable<Chat["meta"]>["status"] | undefined {
  if (!meta?.isMaster) return meta?.status;
  const brief = masters.find((m) => (m.hostId === environmentId || m.hostId === ref.host) && m.brief.id === meta.id)?.brief;
  return masterRunning(meta.status, brief, subsOf(masters.map((m) => m.brief))) ? "running" : meta.status;
}

export function chatStatus(chat: Chat, masters: Masters) {
  const { meta } = chat;
  return meta && displayStatus({ ...meta, status: shownStatus(chat, masters)!, failure: meta.failure?.summary });
}

export function details(chat: Chat, masters: Masters) {
  const { meta, offline } = chat;
  const elapsed = meta && !offline && meta.busySince != null ? turnElapsed({ ...meta, blocks: [] }, Date.now()) : null;
  const kind = meta?.isMaster ? "Master" : (THREAD_LABELS[meta?.threadType ?? "chat"] ?? "Chat");
  const model = meta && modelLabel(meta.provider, meta.model);
  const mark = chatStatus(chat, masters);
  const status = mark ? statusText(mark.state, mark.detail) : "Draft";
  return [kind, model, offline && "Offline", elapsed === null ? status : status + " for " + duration(elapsed)]
    .filter(Boolean)
    .join(", ");
}
