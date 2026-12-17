import { statusText } from "../../../components/ui/status";
import { threadStatus } from "../../../lib/threadStripModel";
import { duration } from "../../../lib/format";
import { modelLabel } from "../../../lib/threads/agents";
import { turnElapsed } from "../../../lib/turnClock";
import { THREAD_LABELS } from "../../../surfaces/threads/threadTypes";
import type { Chat } from "./chats";

export function chatStatus({ meta }: Chat) {
  return meta && threadStatus({ ...meta, failure: meta.failure?.summary });
}

export function details(chat: Chat) {
  const { meta, computer, offline } = chat;
  const elapsed = meta && !offline && meta.busySince != null ? turnElapsed({ ...meta, blocks: [] }, Date.now()) : null;
  const kind = meta?.isMaster ? "Master" : (THREAD_LABELS[meta?.threadType ?? "chat"] ?? "Chat");
  const model = meta && modelLabel(meta.provider, meta.model);
  const mark = chatStatus(chat);
  const status = mark ? statusText(mark.state, mark.detail) : "Draft";
  return [kind, model, computer, offline && "Offline", elapsed === null ? status : status + " for " + duration(elapsed)]
    .filter(Boolean)
    .join(", ");
}
