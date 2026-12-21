import type { SisterView } from "@shared/contract-sister";
import { STATUS_WORD, StatusMark, UnreadMark } from "../../../components/ui/status";
import { useSister } from "./client";
import { live } from "./living";

/** What her tab says: she works on an answer, or holds an answer he has not seen. */
export type SisterSign = "working" | "unread";

/**
 * Her tab's sign from her view: working while her newest exchange is live (`live`, living.ts: queued, reading or
 * answering), whichever face is in front; unread when her newest finished answer is past his seen mark and another
 * face is in front (in front, he is reading it). Working wins: a question still open says so before an older answer.
 */
export function sisterSign(view: Pick<SisterView, "exchanges" | "seenTo">, front: boolean): SisterSign | null {
  const last = view.exchanges.at(-1);
  if (last && live(last)) return "working";
  return !front && unseen(view) ? "unread" : null;
}

/** Whether an answer of hers is done and unseen. */
function unseen(view: Pick<SisterView, "exchanges" | "seenTo">): boolean {
  const newestDone = [...view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  return newestDone > view.seenTo;
}

/** The Sister tab's sign, drawn in the tab's glyph slot (MasterPage.tsx `GlyphSlot`, `SideFace.Mark`): the status vocabulary's working mark while she
 *  answers, the kit's dot for an answer unseen, each said in the tab's name; the glyph is hidden from a screen reader. */
export function SisterMark({ masterId, environmentId, front }: { masterId: string; environmentId: string; front: boolean }) {
  const { state } = useSister(masterId, environmentId);
  const sign = state.phase === "ready" ? sisterSign(state.view, front) : null;
  if (sign === "working")
    return (
      <>
        <span className="sr-only">: {STATUS_WORD.working.toLowerCase()}</span>
        <StatusMark state="working" word={false} aria-hidden />
      </>
    );
  if (sign === "unread")
    return (
      <>
        <span className="sr-only">: a new answer</span>
        <UnreadMark />
      </>
    );
  return null;
}

/** Her unseen answer on the folded pane's control: the same still dot, in the control's top corner. */
export function SisterUnseen({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  const { state } = useSister(masterId, environmentId);
  if (state.phase !== "ready" || !unseen(state.view)) return null;
  return (
    <>
      <span hidden data-fold-says>
        a new answer
      </span>
      <UnreadMark className="absolute top-0 right-0" />
    </>
  );
}
