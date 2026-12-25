import type { ServersState, ServerTransfer } from "@shared/contract-servers";
import { loadToast } from "../../../components/ui/toaster";
import { systemNotice } from "../../../lib/native";
import { copyName, copyOver } from "./copyWords";
import type { Call } from "./ends";

/**
 * The copies he started in this window, followed to their end wherever he is by then. With the list on screen its rows
 * say it all. Away from it the service is asked now and then, and one that took a while, failed or needs an answer is
 * told: in the window, and by the system while no window of Docket is in front.
 */
const ASK_MS = 3_000;
/** A copy this long was one he turned away from. */
export const LONG_MS = 10_000;

interface Watched {
  call: Call;
  /** he left the list while it ran */
  left: boolean;
  /** the clash he was told of */
  asked: boolean;
}
const watched = new Map<string, Watched>();
let lists = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function pace(): void {
  const want = watched.size > 0 && lists === 0;
  if (want && !timer) timer = setInterval(() => void ask(), ASK_MS);
  else if (!want && timer) {
    clearInterval(timer);
    timer = null;
  }
}
async function ask(): Promise<void> {
  const [first] = watched.values();
  const state = await first?.call("servers.state", {}).catch(() => null);
  if (state && lists === 0) seeCopies(state);
}

export function watchCopy(call: Call, t: ServerTransfer): void {
  watched.set(t.id, { call, left: lists === 0, asked: false });
  pace();
}
/** The list is on screen until the answer is called. */
export function listShown(): () => void {
  lists++;
  pace();
  return () => {
    lists--;
    if (lists === 0) for (const w of watched.values()) w.left = true;
    pace();
  };
}

function tell(id: string, words: string, body: string, bad = false): void {
  if (lists === 0) void loadToast().then((toast) => (bad ? toast.error(words, { description: body }) : toast.success(words, { description: body })));
  void systemNotice.show({ key: `servers-copy:${id}`, title: words, body });
}

/** What the service says of all copies now. */
export function seeCopies(state: Pick<ServersState, "transfers" | "servers">): void {
  for (const [id, w] of [...watched]) {
    const t = state.transfers.find((x) => x.id === id);
    if (!t) {
      watched.delete(id);
      continue;
    }
    const to = t.to;
    const where = to.at === "server" ? (state.servers.find((s) => s.id === to.serverId)?.name ?? "the server") : "the computer";
    if (t.state === "clash") {
      if (!w.asked && w.left) tell(id, `“${copyName(t)}” waits for you`, `A name is already on ${where}. Answer in Servers, under Copies.`);
      w.asked = true;
      continue;
    }
    w.asked = false;
    if (!copyOver(t)) continue;
    watched.delete(id);
    const long = (t.endedAt ?? Date.now()) - t.startedAt >= LONG_MS;
    if (t.state === "failed") tell(id, `Could not copy “${copyName(t)}”`, t.error ?? `It did not reach ${where}.`, true);
    else if (t.state === "done" && (long || w.left)) tell(id, `Copied “${copyName(t)}”`, t.error ?? `It is on ${where} now.`);
  }
  pace();
}
/** For a test: as at the app's start. */
export function resetWatch(): void {
  watched.clear();
  lists = 0;
  pace();
}
