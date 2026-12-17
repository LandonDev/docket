import { statusText } from "../../../components/ui/status";
import { threadStatus } from "../../../lib/threadStripModel";
import { duration } from "../../../lib/format";
import { modelLabel } from "../../../lib/threads/agents";
import { turnElapsed } from "../../../lib/turnClock";
import { THREAD_LABELS } from "../../../surfaces/threads/threadTypes";
import type { Chat } from "./chats";

export function statusOf({ meta }: Chat) {
  if (!meta) return "Draft";
  const { state, detail } = threadStatus({ ...meta, failure: meta.failure?.summary });
  return statusText(state, detail);
}

export function details(chat: Chat) {
  const { meta, scope, computer, offline } = chat;
  const elapsed = meta && !offline && meta.busySince != null ? turnElapsed({ ...meta, blocks: [] }, Date.now()) : null;
  const kind = meta?.isMaster ? "Master" : (THREAD_LABELS[meta?.threadType ?? "chat"] ?? "Chat");
  const model = meta && modelLabel(meta.provider, meta.model);
  const identity = model ? kind + " with " + model : kind;
  const status = statusOf(chat);
  return [identity + " on " + computer, scope.place, offline && "Offline", elapsed === null ? status : status + " for " + duration(elapsed)]
    .filter(Boolean)
    .join("\n");
}
