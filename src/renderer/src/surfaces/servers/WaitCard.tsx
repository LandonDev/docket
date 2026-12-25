/** An agent's act that waits for his press (docs/agents/servers.md "Access"): where, exactly what, for which thread. */
import { useState } from "react";
import type { ServerWait } from "@shared/contract-servers";
import { hides, pieces, type Piece } from "@shared/servers/oddText";
import { ACT_VERB } from "@shared/servers/words";
import { ErrorLine } from "../../chrome/ConfirmDialog";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { StatusMark } from "../../components/ui/status";
import { cn } from "../../lib/cn";
import type { ServersPartProps } from "./parts";
import { codeOf, lineOf } from "./said";
import { useThreadNames } from "./threads";

const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function Pieces({ all }: { all: readonly Piece[] }) {
  return all.map((p, i) =>
    p.odd ? (
      <span key={i} data-odd="" className={cn("mx-0.5 rounded-sm border border-current px-1 text-[11px] whitespace-nowrap", p.odd === "Enter" || p.odd === "Tab" ? "text-muted-foreground" : "text-warning")}>
        {p.odd}
      </span>
    ) : (
      p.text
    ),
  );
}

/** What would run, whole: nothing cut, and what would not show drawn as its name. */
export function Exactly({ wait, className }: { wait: Pick<ServerWait, "act" | "exactly">; className?: string }) {
  const all = pieces(wait.exactly, wait.act === "type");
  return (
    <>
      <code className={cn("block min-w-0 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere] [unicode-bidi:isolate]", className)} dir="ltr">
        <Pieces all={all} />
      </code>
      {hides(all) ? <p className="mt-1 text-xs text-pretty text-muted-foreground">Characters that would not show, or could be read as others, are named.</p> : null}
    </>
  );
}

export interface WaitCardProps extends Pick<ServersPartProps, "state" | "call"> {
  wait: ServerWait;
  /** Away from its thread the card says which one asks, and goes there. */
  onThread?: (sessionId: string) => void;
  /** why no press can be sent now (its host is out of reach) */
  held?: string | null;
  className?: string;
}

export function WaitCard({ wait, state, call, onThread, held, className }: WaitCardProps) {
  const [sent, setSent] = useState<"once" | "thread" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nameOf = useThreadNames(onThread ? [wait.sessionId] : []);
  const on = listed(wait.serverIds.map((id) => state.servers.find((s) => s.id === id)?.name ?? "a removed server"));
  const title = `${ACT_VERB[wait.act]} ${on}`;
  const decide = (how: "once" | "thread" | "deny") => {
    setSent(how);
    setError(null);
    call("servers.waits.decide", { waitId: wait.id, allow: how !== "deny", ...(how === "thread" ? { thread: true } : {}) }).catch((err: unknown) => {
      // answered in another window: the push that takes the card away is on its way
      if (codeOf(err) === "not-found") return;
      setSent(null);
      setError(lineOf(err));
    });
  };
  const off = !!sent || !!held;
  const presses = (
    <span className="mt-2 flex w-fit flex-wrap items-center gap-2">
      <Button size="sm" disabled={off} onClick={() => decide("once")}>
        Allow once
      </Button>
      <Tip label={`Until you end it, this thread does anything on ${on} without asking`}>
        <Button size="sm" variant="secondary" disabled={off} onClick={() => decide("thread")}>
          Allow for this thread
        </Button>
      </Tip>
      <Button size="sm" variant="secondary" disabled={off} onClick={() => decide("deny")}>
        Deny
      </Button>
    </span>
  );
  return (
    <div role="group" aria-label={title} data-slot="server-wait" className={cn("flex min-w-0 items-start gap-2 font-sans", className)}>
      <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
        <StatusMark state="waiting" word={false} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[13px] leading-5 font-medium text-foreground [overflow-wrap:anywhere]">{title}</span>
        {onThread ? (
          <Button variant="link" className="h-5 w-fit max-w-full justify-start px-0 text-xs font-normal text-muted-foreground" onClick={() => onThread(wait.sessionId)}>
            <span className="min-w-0 truncate">{nameOf(wait.sessionId)}</span>
          </Button>
        ) : null}
        <Exactly wait={wait} className="mt-0.5" />
        {held ? <Tip label={held}>{presses}</Tip> : presses}
        <ErrorLine error={error} />
      </div>
    </div>
  );
}
