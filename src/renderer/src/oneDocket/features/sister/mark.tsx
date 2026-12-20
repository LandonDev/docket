import { StatusMark, UnreadMark } from "../../../components/ui/status";
import { useSister } from "./client";

/** The mark on the Sister tab while another face is in front: working while she answers, a dot for an answer unseen. */
export function SisterMark({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  const { state } = useSister(masterId, environmentId);
  if (state.phase !== "ready") return null;
  const last = state.view.exchanges.at(-1);
  if (last && (last.state === "reading" || last.state === "answering" || last.state === "queued")) return <StatusMark state="working" word={false} />;
  return unseen(state.view) ? <UnreadMark /> : null;
}

/** Whether an answer of hers is done and unseen. */
function unseen(view: { exchanges: readonly { id: number; state: string }[]; seenTo: number }): boolean {
  const newestDone = [...view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  return newestDone > view.seenTo;
}

/** Her unseen answer on the folded pane's control: the same still dot, in the control's top corner. */
export function SisterUnseen({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  const { state } = useSister(masterId, environmentId);
  if (state.phase !== "ready" || !unseen(state.view)) return null;
  return (
    <>
      <span className="sr-only">: a new answer</span>
      <UnreadMark className="absolute top-0 right-0" />
    </>
  );
}
