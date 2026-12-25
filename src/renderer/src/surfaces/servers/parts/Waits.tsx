import { threadPlace } from "@shared/servers/peer";
import { workOpenPort } from "../../../lib/workSwitch";
import type { ServersPartProps } from "../parts";
import { SignInCards, signInsOf } from "../SignInCard";
import { WaitCard } from "../WaitCard";

const openThread = (sessionId: string): void => workOpenPort.get()?.(threadPlace(sessionId).id);

/** What waits for him now, one card each, over whatever the page shows: a sign-in, which has a time limit, then what agents ask. Nothing while nothing waits. */
export function Body({ env, state, call }: ServersPartProps) {
  if (!state.waits.length && !signInsOf(state.live).length) return null;
  const waits = [...state.waits].sort((a, b) => a.askedAt - b.askedAt);
  return (
    // Several stand in their own scroll, so what he had open stays on screen under them.
    <div role="region" aria-label={state.waits.length ? "Agents ask" : "Sign in"} className="flex max-h-[45%] shrink-0 flex-col gap-3 overflow-x-hidden overflow-y-auto border-b border-border px-4 py-3">
      <SignInCards env={env} state={state} call={call} />
      {waits.map((wait) => (
        <WaitCard key={wait.id} wait={wait} state={state} call={call} onThread={openThread} />
      ))}
    </div>
  );
}
