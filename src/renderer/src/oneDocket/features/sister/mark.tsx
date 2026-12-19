import { StatusMark, UnreadMark } from "../../../components/ui/status";
import { useSister } from "./client";

/** The mark on the Sister tab while another face is in front: working while she answers, a dot for an answer unseen. */
export function SisterMark({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  const { state } = useSister(masterId, environmentId);
  if (state.phase !== "ready") return null;
  const last = state.view.exchanges.at(-1);
  if (last && (last.state === "reading" || last.state === "answering" || last.state === "queued")) return <StatusMark state="working" word={false} />;
  const newestDone = [...state.view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  return newestDone > state.view.seenTo ? <UnreadMark /> : null;
}
