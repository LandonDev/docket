import { useCallback, useSyncExternalStore, type ComponentType } from "react";
import type { Session } from "../../../lib/session";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { sessionStore, useSessionMetaValue } from "../../../lib/tcserver/store";
import { threadStateOf } from "../../../components/ui/status";
import { settledWithAgents } from "../../../lib/threadStripModel";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";

/**
 * The faces beside a master's board (docs/agents/one-docket.md "The master page"): Sister and Resources, each
 * a sibling build that binds its own, the sign the built-in Transcript face wears on its tab, and the run plan card
 * at the board's head. The page imports none of them:
 * each binds once at load (oneDocket/root/OneApp.tsx), and a face bound after the page is drawn shows at once.
 * Until a face is bound its tab shows the page's own empty line.
 */

export type SideFaceId = "sister" | "resources";

export type SideFaceProps = {
  /** The master's session id as the window's store holds it. */
  masterId: string;
  /** The master's host, as this window's slot for it. */
  environmentId: string;
  /** Call after words were placed in the master's draft: the page shows the log and the master's field. */
  onTold?: () => void;
};

export type SideFace = {
  /** The face's body: fills `flex min-h-0 min-w-0 flex-1 flex-col`, draws no head, docks its own field. May be lazy. */
  Body: ComponentType<SideFaceProps>;
  /** Its tab's sign, drawn in the tab's glyph slot in the glyph's place (MasterPage.tsx `GlyphSlot`): nothing, the
   *  status vocabulary's working mark, or the kit's `UnreadMark`, each with hidden words that join the tab's name
   *  (": working", ": a new answer"). It is mounted with the tabs, pane open or folded. `front`: the face is before
   *  him now (the pane open on it), so a face marks nothing he is already looking at. The slot is always there; a
   *  mark takes no room of its own and never moves a tab. */
  Mark?: ComponentType<{ masterId: string; environmentId: string; front: boolean }>;
  /** What the face holds unseen, on the pane's fold control while the pane is folded on a wide window, where no tab
   *  shows: the kit's `UnreadMark` in the control's corner and its words in a hidden `data-fold-says` span, which the
   *  page joins into the control's name with whatever else is said there (": a new answer, a new resource"); or
   *  nothing. */
  Unseen?: ComponentType<{ masterId: string; environmentId: string }>;
};

/** What the Transcript tab says of the transcript it holds: the master's turn runs, or its turn ended and it watches
 *  what it left running (docs/agents/background-work-and-watching.md). */
export type TranscriptSign = "working" | "watching";

/**
 * The Transcript tab's sign, or nothing at rest: what the transcript's own foot says of its turn (TurnEnd.tsx: the
 * live working line while the turn runs, the watching line once it ended behind a batch, subagents or background
 * work), so the tab and the transcript under it never disagree. It reads the master's own turn and nothing else. A
 * row elsewhere says more: it reads a resting master over a batch at work as Running (`masterRunning`) and a tree
 * with a paused thread as Paused, because a row stands for the whole batch. Here the board beside the tab says the
 * batch, and its head and Needs you say Needs you, paused and failed.
 */
export function transcriptSign(meta: Pick<SessionMeta, "status" | "background">): TranscriptSign | null {
  const own = threadStateOf(meta.status);
  if (own === "working") return "working";
  return own === "watching" || settledWithAgents(own, meta.background) ? "watching" : null;
}

/**
 * The sign from his own press: the window marks the master's open session busy the moment he sends
 * (`appendOptimisticUser`), seconds before its host says the turn runs, so the tab says working at once. A send that
 * fails takes the mark back (the shell's `noteSystem`), and the sign with it. A master that waits on him (an
 * approval) is busy too and draws no sign, as before.
 */
export function signFromPress(own: TranscriptSign | null, busy: boolean, status: SessionMeta["status"] | undefined): TranscriptSign | null {
  return busy && status !== "waiting" ? "working" : own;
}

/** His newest message to the master that its host has not echoed yet, by the id the window gave it at the press;
 *  empty with none. A send, and a message sent into a running turn, each put one at the transcript's end. */
export function lastSend(session: Pick<Session, "blocks"> | undefined): string {
  const last = session?.blocks.at(-1);
  return last?.role === "user" && last.pending ? last.id : "";
}

/**
 * The sign of this master, followed: a render only when it changes. `pressed`: the sign is working by his press
 * alone, the host has not said so yet. `sent`: `lastSend`, which changes once at each press.
 */
export function useTranscriptSign(masterId: string): { sign: TranscriptSign | null; pressed: boolean; sent: string } {
  const own = useSessionMetaValue(masterId, transcriptSign) ?? null;
  const status = useSessionMetaValue(masterId, (meta) => meta.status);
  // One session's changes; the snapshots are a flag and an id, so a streamed word renders nothing here.
  const subscribe = useCallback((listener: () => void) => sessionStore.subscribeSession(masterId, listener), [masterId]);
  const busy = useSyncExternalStore(subscribe, () => !!sessionStore.get(masterId)?.busy);
  const sent = useSyncExternalStore(subscribe, () => lastSend(sessionStore.get(masterId)));
  const sign = signFromPress(own, busy, status);
  return { sign, pressed: sign === "working" && own !== "working", sent };
}

export type RunPlanCard = ComponentType<{ masterId: string; environmentId: string }>;

type Bound = { sister: SideFace | null; resources: SideFace | null; runPlan: RunPlanCard | null };

let bound: Bound = { sister: null, resources: null, runPlan: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<Bound>): void => {
  bound = { ...bound, ...patch };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Fill a face. Returns the release. */
export function bindSideFace(id: SideFaceId, face: SideFace): () => void {
  set({ [id]: face });
  return () => {
    if (bound[id] === face) set({ [id]: null });
  };
}

/** Fill the run plan card's slot. Returns the release. */
export function bindRunPlan(card: RunPlanCard): () => void {
  set({ runPlan: card });
  return () => {
    if (bound.runPlan === card) set({ runPlan: null });
  };
}

/** What is bound now, followed. */
export function useBoundFaces(): Bound {
  return useSyncExternalStore(subscribe, () => bound);
}

/** The run plan card's slot: the bound card, or nothing. */
function RunPlanSlot({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  const Card = useBoundFaces().runPlan;
  return Card ? (
    <div className="mx-auto w-full max-w-[1120px] shrink-0 px-3 pt-3" data-run-plan-slot>
      <Card masterId={masterId} environmentId={environmentId} />
    </div>
  ) : null;
}

/** One Docket's master page, bound at load: the shared page reads it through its port. */
export function bindMasterPage(Page: NonNullable<typeof masterFacesPort.faces>["Page"]): () => void {
  masterFacesPort.faces = { Page, RunPlan: RunPlanSlot };
  return () => void (masterFacesPort.faces = null);
}
