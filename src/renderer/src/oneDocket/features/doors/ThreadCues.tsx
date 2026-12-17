import { AgentsCue } from "../../../chrome/AgentsCue";
import { ComputerCue } from "../../../chrome/ComputerCue";
import { OpenBesideButton } from "../../../chrome/OpenBesideButton";
import { registry } from "../../../lib/connection";
import { usePanelRoom } from "../../../lib/rightPanel";
import { sessionStore, useSessionMeta } from "../../../lib/tcserver/store";
import { useWorkSessionId } from "../../../lib/workRow";

export function ThreadCues({ id }: { id: string }) {
  const room = usePanelRoom(id);
  const work = useWorkSessionId(id);
  const meta = useSessionMeta(id);
  const env = meta?.environmentId ?? sessionStore.environmentOf(id);
  if (!env || !registry.holds(env)) return null;
  return (
    <div className="one-thread-cues flex min-w-0 items-center gap-0.5 empty:hidden">
      <AgentsCue threadId={id} room={room} />
      <ComputerCue threadId={id} room={room} />
      {work && !sessionStore.isDraft(id) && <OpenBesideButton threadId={id} />}
    </div>
  );
}
