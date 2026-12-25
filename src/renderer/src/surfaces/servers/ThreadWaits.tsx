/**
 * A thread's acts on servers that wait for his press (docs/agents/servers.md "Access"), wherever the thread shows:
 * above its composer, under its row on a master's board, in Overview's Needs you. Mounted only where the thread's row
 * says one waits (`SessionMeta.serverAsks`), so a window asks home for his servers only then.
 */
import { useMemo, type ReactNode, type SyntheticEvent } from "react";
import type { ServerWait } from "@shared/contract-servers";
import { threadPlace } from "@shared/servers/peer";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { servers, useServers } from "../../lib/servers";
import { SignInCards, signInsOf } from "./SignInCard";
import { WaitCard } from "./WaitCard";

const OUT_OF_REACH = "The computer that keeps your servers is out of reach";
const NONE: readonly ServerWait[] = [];

/** The oldest first: the one that has waited longest is answered first, and a new one moves none. */
export const waitsOf = (waits: readonly ServerWait[], threadId: string): ServerWait[] => waits.filter((w) => threadPlace(w.sessionId).id === threadId).sort((a, b) => a.askedAt - b.askedAt);

const stop = (e: SyntheticEvent): void => e.stopPropagation();

export interface ThreadWaitsProps {
  threadId: string;
  /** what stands here until the cards do */
  fallback?: ReactNode;
  className?: string;
}

export function ThreadWaits({ threadId, fallback = null, className }: ThreadWaitsProps) {
  const state = useServers((kept) => kept.state);
  const linked = useServers((kept) => kept.linked);
  const env = useServers((kept) => kept.env);
  const refused = useServers((kept) => kept.refused);
  const waits = useMemo(() => (state ? waitsOf(state.waits, threadId) : NONE), [state, threadId]);
  // a sign-in one of its acts brought on: the row says that one waits, not whose it is
  const signsIn = !!state && signInsOf(state.live).length > 0;
  if (state && (waits.length || signsIn))
    return (
      // A row under it opens the thread at a press: the card's presses are its own.
      // Tall ones scroll with their presses at the end, so what would run is passed whole before it is allowed.
      <div data-server-waits="" className={cn("flex max-h-[45vh] min-w-0 flex-col gap-3 overflow-x-hidden overflow-y-auto pb-1", className)} onClick={stop} onKeyDown={stop} onMouseDown={stop}>
        <SignInCards env={env} state={state} call={servers.call} />
        {waits.map((wait) => (
          <WaitCard key={wait.id} wait={wait} state={state} call={servers.call} held={linked ? null : OUT_OF_REACH} />
        ))}
      </div>
    );
  // Known to wait and not to be shown: said, never left out.
  const why = refused ?? (state || linked ? null : `${OUT_OF_REACH}.`);
  if (!why) return fallback;
  return (
    <div data-server-waits="" className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className)} onClick={stop} onKeyDown={stop} onMouseDown={stop}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{`A server act waits for you. ${why}`}</span>
      {refused ? (
        <Button size="xs" variant="secondary" className="shrink-0" onClick={servers.again}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
