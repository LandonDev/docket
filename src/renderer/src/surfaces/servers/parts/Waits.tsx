import { threadPlace } from "@shared/servers/peer";
import { workOpenPort } from "../../../lib/workSwitch";
import type { ServersPartProps } from "../parts";
import { WaitCard } from "../WaitCard";

const openThread = (sessionId: string): void => workOpenPort.get()?.(threadPlace(sessionId).id);

/** What agents ask for now, one card each, over whatever the page shows; nothing while nothing waits. */
export function Body({ state, call }: ServersPartProps) {
  if (!state.waits.length) return null;
  const waits = [...state.waits].sort((a, b) => a.askedAt - b.askedAt);
  return (
    // Several stand in their own scroll, so what he had open stays on screen under them.
    <div role="region" aria-label="Agents ask" className="flex max-h-[45%] shrink-0 flex-col gap-3 overflow-x-hidden overflow-y-auto border-b border-border px-4 py-3">
      {waits.map((wait) => (
        <WaitCard key={wait.id} wait={wait} state={state} call={call} onThread={openThread} />
      ))}
    </div>
  );
}
