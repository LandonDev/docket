// The board's motion, live, for `bun scripts/record-board-motion.ts` (no static ui:preview: its page has no script).
// `mountMotionScene(el)` mounts the app's own MasterView on NIGHT_BOARD (boardFixture.ts) over a stand-in host: a
// Link whose answers (`session.list`, `batch.board`, `batch.timeline`) and pushes (`session`, `board`, `board-status`,
// `board-eta`, `batch`) are the wire's, put on the window's registry the way the Work previews do (kit.preview.tsx
// `answerAs`). Every change is a push into the stores the board reads, never a re-mount:
//   window.__reset(name?)     the host back on the fixture (and the case's start), the board mounted afresh on it;
//                             resolves once it has stood past the gate's waits
//   window.__play(name)       one change of MOTION_CASES, as the host would push it
//   window.__cases            the cases' names
// Rendered by nothing in the app.
import { createRoot, type Root } from "react-dom/client";
import type { BatchState, BoardDigest, FeedSeen, MasterStatus, TimelineEntry } from "@server/shared/contract-batch";
import type { BatchEta } from "@server/shared/contract-eta";
import type { Link } from "../../../lib/connection";
import { registry } from "../../../lib/connection";
import { initMotion } from "../../../lib/motion";
import { setHarnessModels } from "../../../lib/models";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ServerPush, SessionMeta } from "../../../lib/tcserver/types";
import type { Session } from "../../../lib/session";
import { BOARD_LIVE } from "../../../lib/ease";
import { SessionActionsContext, type SessionActions } from "../../threadChat";
import { MasterView } from "../MasterView";
import { resetBoardViews } from "./boardView";
import { NIGHT_BOARD, NIGHT_CLOCK } from "./boardFixture";
import { resetTaskFolds } from "./taskFold";

const MASTER = "m";
const MIN = 60_000;
type Wire = Omit<SessionMeta, "environmentId">;
const wire = ({ environmentId: _e, ...rest }: SessionMeta): Wire => rest;

/** What the host holds for the batch: the stand-in answers from it and a change edits it, then pushes. */
type HostState = {
  metas: Map<string, SessionMeta>;
  digests: Map<string, BoardDigest>;
  batch: BatchState;
  status: MasterStatus | null;
  seen: FeedSeen;
  eta: BatchEta | null;
  timeline: TimelineEntry[];
};

const masterMeta = { ...NIGHT_BOARD.rows[0].meta, id: MASTER, title: "Offline mode for the phone app", masterId: null, isMaster: true, status: "running", threadType: "chat" } as unknown as SessionMeta;

/** He looked a minute before the scene's clock: everything is seen, so the board opens calm and stays put. */
function fresh(): HostState {
  return {
    metas: new Map([masterMeta, ...NIGHT_BOARD.rows.map((r) => r.meta)].map((m) => [m.id, m])),
    digests: new Map(NIGHT_BOARD.rows.map((r) => [r.meta.id, r.digest])),
    batch: structuredClone(NIGHT_BOARD.batch),
    status: NIGHT_BOARD.status,
    seen: { at: NIGHT_CLOCK - MIN, lookedAt: NIGHT_CLOCK - MIN },
    eta: NIGHT_BOARD.eta ?? null,
    timeline: [...NIGHT_BOARD.timeline].sort((a, b) => b.at - a.at),
  };
}

let host = fresh();
const pushes = new Set<(push: ServerPush) => void>();
const push = (p: unknown): void => {
  for (const l of [...pushes]) l(p as ServerPush);
};

const answer = (method: string, params: Record<string, unknown>): unknown => {
  if (method === "session.list") return [...host.metas.values()].map(wire);
  if (method === "batch.board")
    return {
      children: [...host.metas.values()].filter((m) => m.masterId === MASTER).map(wire),
      digests: Object.fromEntries(host.digests),
      state: host.batch,
      status: host.status,
      seen: host.seen,
      past: true,
      eta: host.eta,
    };
  if (method === "batch.get") return host.batch;
  if (method === "batch.timeline") {
    const before = typeof params.before === "number" ? params.before : Infinity;
    return { entries: host.timeline.filter((e) => e.at < before), before: null, seen: host.seen };
  }
  if (method === "batch.seen") return (host.seen = { at: Math.max(host.seen.at, Number(params.at) || 0), lookedAt: Date.now() });
  if (method === "session.notes.get") return { text: "", updatedAt: null, path: null };
  if (method === "resources.listAll") return { resources: [] };
  return null;
};

/** The stand-in host's link: the wire's answers and pushes, no socket. */
const link = {
  environmentId: "local",
  profile: "local",
  connected: true,
  request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return Promise.resolve(answer(method, params) as T);
  },
  onPush(listener: (push: ServerPush) => void) {
    pushes.add(listener);
    return () => void pushes.delete(listener);
  },
  onOpen: () => () => {},
  onClose: () => () => {},
} as unknown as Link;

const STATUS = { transport: "open", fresh: true, lastHello: { environmentId: "local", contract: 3, caps: ["read", "operate", "approve", "admin"] }, lastError: null, nextRetryAt: null, route: 0, attempts: 0 } as unknown as ReturnType<typeof registry.statusOf>;
const STATUSES = new Map([["local", STATUS]]);
const ENVIRONMENTS = [{ id: "local", name: "This Mac", routes: [], credentialRef: null }];
Object.assign(registry, {
  link: () => link,
  linkOf: () => link,
  primary: () => link,
  statusOf: () => STATUS,
  statuses: () => STATUSES,
  environments: () => ENVIRONMENTS,
  environmentsSnapshot: () => ENVIRONMENTS,
  environment: () => ENVIRONMENTS[0],
  onLink: (listener: (l: Link, event: string) => void) => (listener(link, "added"), () => {}),
});

setHarnessModels("codex", [{ id: "codex:gpt-6.2-sol", nativeId: "gpt-6.2-sol", harness: "codex", name: "GPT-6.2 Sol" }]);

// The scene's clock runs from the fixture's morning, at the page's own pace, so ages and times read as the fixture's.
const realNow = Date.now.bind(Date);
const startedAt = realNow();
Date.now = () => NIGHT_CLOCK + (realNow() - startedAt);

// The host's edits and their pushes, one per case.
const setMeta = (id: string, over: Partial<SessionMeta>): void => {
  const meta = { ...host.metas.get(id)!, ...over, updatedAt: Date.now() };
  host.metas.set(id, meta);
  push({ push: "session", session: wire(meta) });
};
const setDigest = (id: string, digest: BoardDigest): void => {
  host.digests.set(id, digest);
  push({ push: "board", masterId: MASTER, sessionId: id, digest });
};
const setBatch = (over: Partial<BatchState>): void => {
  host.batch = { ...host.batch, ...over };
  push({ push: "batch", state: host.batch });
};
/** A thread's branch lands: the batch lists it landed, the thread settles. */
const land = (id: string): void => {
  setBatch({ landed: [...host.batch.landed, id], pending: host.batch.pending.filter((p) => p !== id) });
  setMeta(id, { status: "idle", busyWith: undefined });
  setDigest(id, { since: Date.now() });
};
/** A Working thread stops on a question for him: it goes to Needs you. */
const ask = (id: string, question: string): void => {
  setMeta(id, { status: "waiting", busyWith: undefined });
  setDigest(id, { ...host.digests.get(id), since: Date.now(), question });
};

const NEW_STATUS = "Two-device edits keeps both edits now. Left: the conflict screen, then tests and release.";

/** One case: how the host stands before it (the fixture, else `start` over it) and the change, as the host pushes it. */
type MotionCase = { start?: () => void; play: () => void };

const newUpdate = (): void => {
  const status: MasterStatus = { line: NEW_STATUS, at: Date.now(), movedAt: Date.now(), stale: false };
  host.status = status;
  host.timeline = [{ kind: "status", at: status.at, text: status.line }, ...host.timeline];
  push({ push: "board-status", masterId: MASTER, status });
};
const QUESTION = "Put the bar under the title, or in the toolbar?";

/** The ruling's cases (s1-notes.md "Motion on the board"), each one change as the host pushes it. */
export const MOTION_CASES: Record<string, MotionCase> = {
  // The board's first appearance: mounted on the same host state, nothing moves.
  "first-appearance": { play: () => mount() },
  // A new update of the master's while he has seen everything: the head's sentence and its mark; the update the head
  // held is seen, so it goes to the seen side of Updates.
  "new-update": { play: newUpdate },
  // The same while the head's update is still unseen: it joins Updates above the rule.
  "new-update-head-unseen": {
    start: () => {
      const at = NIGHT_BOARD.status!.at - MIN;
      host.seen = { at, lookedAt: at };
    },
    play: newUpdate,
  },
  // The batch's finish moves: the head's time changes in place.
  "finish-moves": {
    play: () => {
      const finish = host.eta!.finish!;
      host.eta = { ...host.eta!, finish: { ...finish, at: finish.at + 25 * MIN, low: finish.low + 25 * MIN, high: finish.high + 25 * MIN, asOf: Date.now() } };
      push({ push: "board-eta", masterId: MASTER, eta: host.eta });
    },
  },
  // One row's Done by moves: its time changes in place.
  "row-done-by": {
    play: () => {
      const digest = host.digests.get("search")!;
      const eta = digest.eta!;
      setDigest("search", { ...digest, eta: { ...eta, at: eta.at + 20 * MIN, low: eta.low + 20 * MIN, high: eta.high + 20 * MIN, asOf: Date.now() } });
    },
  },
  // A Working row stops on a question: it travels up to Needs you and the rows it left close the gap.
  "row-changes-group": { play: () => ask("bar", QUESTION) },
  // Three changes in one moment: two land and one asks; one motion.
  burst: {
    play: () => {
      land("search");
      land("signin");
      ask("bar", QUESTION);
    },
  },
  // Five new threads at once: a page read, they come in still and nothing glides.
  "many-new-rows": {
    play: () => {
      const base = host.metas.get("conflict")!;
      ["Widget offline", "Share sheet offline", "Watch offline", "Spotlight offline", "Siri offline"].forEach((title, i) => {
        const id = `new${String(i)}`;
        const meta = { ...base, id, title, status: "queued", createdAt: Date.now(), updatedAt: Date.now() } as SessionMeta;
        host.metas.set(id, meta);
        host.digests.set(id, { since: Date.now(), wait: { kind: "sibling", title: "Two-device edits" } });
        host.batch = { ...host.batch, pending: [...host.batch.pending, id] };
        push({ push: "session", session: wire(meta) });
        push({ push: "board", masterId: MASTER, sessionId: id, digest: host.digests.get(id) });
      });
      push({ push: "batch", state: host.batch });
    },
  },
  // A row's own status changes: its line fades in place.
  "status-line": {
    play: () => {
      const digest = host.digests.get("search")!;
      setDigest("search", { ...digest, state: "Search works offline for 5,000 notes; writing the tests.", stateAt: Date.now() });
    },
  },
  // His own press, then at once the same change as row-changes-group: it lands in the same frame. The recorder presses
  // with a real mouse first; the case presses too, so it stands alone.
  "own-press": {
    play: () => {
      window.dispatchEvent(new PointerEvent("pointerdown"));
      ask("bar", QUESTION);
    },
  },
  // What came while the window was in the back: the window hides, an update and a group change arrive, and 600 ms
  // later it shows again; nothing replays.
  "while-hidden": {
    play: () => {
      setHidden(true);
      newUpdate();
      ask("bar", QUESTION);
      setTimeout(() => setHidden(false), 600);
    },
  },
};

/** The page in the back, as the gate reads it (document.hidden and its event): headless Chrome cannot be hidden. */
let hidden = false;
Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
function setHidden(next: boolean): void {
  hidden = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

const session = { id: MASTER, environmentId: "local", title: masterMeta.title, cwd: "/repo", projectId: "p1", workspaceId: null, status: "running", isMaster: true, blocks: [] } as unknown as Session;
const actions = new Proxy({}, { get: () => () => {} }) as SessionActions;
const noop = (): void => {};

function Chat() {
  return <div className="flex min-h-0 flex-1 flex-col bg-background" />;
}

let root: Root | null = null;
let into: HTMLElement | null = null;

/** The board mounted afresh on the host as it stands, as the app mounts it when he opens the master. */
function mount(): void {
  root?.unmount();
  sessionStore.reset();
  resetBoardViews();
  resetTaskFolds();
  localStorage.clear();
  sessionStore.attach(link);
  root = createRoot(into!);
  root.render(
    <SessionActionsContext.Provider value={actions}>
      <MasterView session={session} renderChat={() => <Chat />} composing={false} onArmNewPass={noop} onOpenFile={noop} onOpenDiff={noop} onOpenSession={noop} />
    </SessionActionsContext.Provider>,
  );
}

/** The host back on the fixture (and the case's start), the board mounted on it with the chat folded so the board has
 *  the page's width; resolves once it has stood past the gate's waits. */
async function reset(name?: string): Promise<void> {
  setHidden(false);
  host = fresh();
  if (name) MOTION_CASES[name]?.start?.();
  mount();
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  await wait(300);
  // A click alone (no pointer press, so the gate hears nothing): the chat's fold is kept per thread, so once is enough.
  into!.querySelector<HTMLElement>("[data-board] [aria-label='Conversation'][aria-pressed='true']")?.click();
  await wait(Math.max(BOARD_LIVE.openMs, BOARD_LIVE.catchUpMs) + 300);
}

/** Mount the scene into `container` and hand the recorder its two calls. */
export function mountMotionScene(container: HTMLElement): void {
  initMotion();
  const w = window as unknown as Record<string, unknown>;
  w.__cases = Object.keys(MOTION_CASES);
  into = container;
  w.__reset = (name?: string) => reset(name);
  w.__play = (name: string) => {
    const one = MOTION_CASES[name];
    if (!one) throw new Error(`No case ${name}`);
    one.play();
  };
}
