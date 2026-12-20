import { foldAsks, parseAskEvents, type Ask, type AskEvent, type AskThread } from "@shared/askList";
import { ASK_LIST_FEATURE, type AskPress } from "@shared/contract-askList";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";

/**
 * The list of what he asked for, as this window reads it (docs/agents/asks-list.md). Every computer of his holds
 * the same events, so the window asks only the host it is a window of, and follows that host's pushes: each
 * carries the new events alone. An ask a push did not touch keeps the object it had, so its row is not drawn
 * again (docs/agents/renderer-over-time.md).
 */

export type AsksState = "loading" | "ready" | "offline" | "old" | "denied";
export type AsksSnapshot = { state: AsksState; asks: readonly Ask[] };

/** The same asks, each one that reads as it did before being the object it was. */
export function keepAsks(before: readonly Ask[], after: readonly Ask[]): readonly Ask[] {
  const had = new Map(before.map((ask) => [ask.id, ask]));
  let same = before.length === after.length;
  const kept = after.map((ask, index) => {
    const old = had.get(ask.id);
    const keep = old && JSON.stringify(old) === JSON.stringify(ask) ? old : ask;
    if (keep !== before[index]) same = false;
    return keep;
  });
  return same ? before : kept;
}

export function createAsksStore(link: () => EnvLink | undefined = () => registry.primary()) {
  let snapshot: AsksSnapshot = { state: "loading", asks: [] };
  let events = new Map<string, AskEvent>();
  const listeners = new Set<() => void>();
  let off: (() => void)[] = [];
  let generation = 0;

  function publish(state: AsksState, fold = false) {
    const asks = fold ? keepAsks(snapshot.asks, foldAsks([...events.values()])) : snapshot.asks;
    if (state === snapshot.state && asks === snapshot.asks) return;
    snapshot = { state, asks };
    for (const listener of listeners) listener();
  }

  function take(incoming: unknown): boolean {
    let added = false;
    for (const event of parseAskEvents(incoming)) {
      if (events.has(event.id)) continue;
      events.set(event.id, event);
      added = true;
    }
    return added;
  }

  async function read(from: EnvLink) {
    const mine = ++generation;
    if (!from.connected || !from.transport?.hello) return publish("offline");
    if (!from.transport.hello.features?.includes(ASK_LIST_FEATURE)) return publish("old");
    try {
      const answer = (await from.request("askList.get", { watch: true }, { retry: false })) as { askList?: unknown };
      if (mine !== generation) return;
      // The host's answer is the whole set: an ask deleted while this window was away is gone from it.
      events = new Map();
      take(answer.askList);
      publish("ready", true);
    } catch (error) {
      if (mine === generation) publish(/forbidden|unauthorized/i.test(String(error)) ? "denied" : "offline");
    }
  }

  function start() {
    const from = link();
    if (!from) return publish("offline");
    off = [
      from.onOpen(() => void read(from)),
      from.onClose(() => publish("offline")),
      from.onPush((push) => {
        if (push.push === "askList") {
          if (take(push.askList)) publish(snapshot.state === "loading" ? "loading" : "ready", true);
        } else if (push.push === "resync") void read(from);
      }),
    ];
    void read(from);
  }

  function stop() {
    generation++;
    for (const each of off) each();
    off = [];
    const from = link();
    if (from?.connected) void from.request("askList.get", { watch: false }, { retry: false }).catch(() => {});
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    /** His press. The host answers with the event it made, drawn at once; its push follows and adds nothing. */
    async press(press: AskPress): Promise<void> {
      const from = link();
      if (!from) throw new Error("Not connected.");
      const answer = (await from.request("askList.press", press, { retry: false })) as { askList?: unknown };
      if (take(answer.askList)) publish(snapshot.state, true);
    },
  };
}

export type AsksStore = ReturnType<typeof createAsksStore>;
export const asksStore = createAsksStore();

/** The window's link to the computer a thread or a picture lives on, by that computer's own id. */
export const linkOfHost = (host: string): EnvLink | undefined => registry.links().find((each) => each.transport?.hello?.environmentId === host);

/**
 * Tell an ask's thread, as his own message: the press that reopened it, or what he typed after. False when the
 * thread's computer is out of reach or the thread is gone; the ask itself is already open again on the list.
 */
export async function tellThread(thread: AskThread | undefined, text: string): Promise<boolean> {
  const to = thread && linkOfHost(thread.host);
  if (!thread || !to?.connected) return false;
  try {
    await to.request("session.send", { sessionId: thread.sessionId, text }, { retry: false });
    return true;
  } catch {
    return false;
  }
}

/** What the thread reads when he presses Still wrong: his words for the ask, the release it came back from, its id. */
export function stillWrongWords(ask: Ask): string {
  const from = ask.release ? ` after ${ask.release}` : "";
  return `Still wrong${from}: “${ask.words}”. This ask is open again on my Asks list (note_asks id ${ask.id}).`;
}
