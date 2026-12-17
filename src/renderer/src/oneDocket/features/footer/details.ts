import { statusText } from "../../../components/ui/status";
import { threadStatus } from "../../../lib/threadStripModel";
import { duration } from "../../../lib/format";
import { modelLabel } from "../../../lib/threads/agents";
import { turnElapsed } from "../../../lib/turnClock";
import type { Chat } from "./chats";

export function statusOf({ meta }: Chat) {
  if (!meta) return "Draft";
  const { state, detail } = threadStatus({ ...meta, failure: meta.failure?.summary });
  return statusText(state, detail);
}

export function details(chat: Chat) {
  const { meta, scope, computer, offline } = chat;
  const elapsed = meta && !offline && meta.busySince != null ? turnElapsed({ ...meta, blocks: [] }, Date.now()) : null;
  return [
    scope.place + " on " + computer,
    offline && "Offline",
    meta && modelLabel(meta.provider, meta.model),
    statusOf(chat),
    elapsed !== null && duration(elapsed),
  ]
    .filter(Boolean)
    .join(". ");
}
