import { useSyncExternalStore, type ComponentType } from "react";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { useSessionMetaValue } from "../../../lib/tcserver/store";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";
import { displayStatus } from "../displayStatus";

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
  /** The mark on its tab, drawn only while another face is in front; nothing when there is nothing to say. */
  Mark?: ComponentType<{ masterId: string; environmentId: string }>;
  /** What the face holds unseen, on the pane's fold control while the pane is folded on a wide window, where no tab
   *  shows: the kit's `UnreadMark` in the control's corner with hidden words for its name, or nothing. */
  Unseen?: ComponentType<{ masterId: string; environmentId: string }>;
};

/** What the Transcript tab says of the master whose transcript it holds: its turn runs, or its turn ended and it
 *  watches what it left running (docs/agents/background-work-and-watching.md). */
export type TranscriptSign = "working" | "watching";

/**
 * The master's own state as the Transcript tab's sign, or nothing at rest. It is the state a thread's row reads
 * (`displayStatus`), from the master's own turn: a batch at work under a master at rest is the board's to say
 * (`masterRunning`), not the transcript's. Needs you, paused, failed and done draw no sign here: the board's head
 * and its Needs you say them.
 */
export function transcriptSign(meta: SessionMeta): TranscriptSign | null {
  const { state } = displayStatus({ ...meta, failure: meta.failure?.summary });
  return state === "working" || state === "watching" ? state : null;
}

/** The sign of this master, followed: a render only when it changes. */
export function useTranscriptSign(masterId: string): TranscriptSign | null {
  return useSessionMetaValue(masterId, transcriptSign) ?? null;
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
