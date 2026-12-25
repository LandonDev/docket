/** A sign-in that waits for him (docs/agents/servers.md "13. OpenSSH fallback and import"): a touch of a security key, or a word he types, until its time is up. */
import { useState } from "react";
import type { ServerLive } from "@shared/contract-servers";
import { signInWords } from "@shared/servers/words";
import { ErrorLine } from "../../chrome/ConfirmDialog";
import { BusyLabel, Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StatusMark } from "../../components/ui/status";
import { useNow } from "../../lib/duration";
import type { ServersPartProps } from "./parts";
import { codeOf, computerInLine, lineOf } from "./said";

type Asking = ServerLive & { asks: NonNullable<ServerLive["asks"]> };
type At = Pick<ServersPartProps, "env" | "state" | "call">;
export const signInsOf = (live: readonly ServerLive[], serverId?: string): Asking[] => live.filter((l): l is Asking => !!l.asks && (!serverId || l.serverId === serverId));

export function SignInCards({ serverId, ...at }: At & { serverId?: string }) {
  return signInsOf(at.state.live, serverId).map((live) => <SignInCard key={live.asks.id} live={live} {...at} />);
}

const FIELD = { pin: "PIN", passphrase: "Passphrase", password: "Password" } as const;

function SignInCard({ live, env, state, call }: At & { live: Asking }) {
  const { kind, what, until, id } = live.asks;
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // no clock runs for a pane that is not on screen
  const now = useNow(true);
  const left = now ? Math.max(0, Math.ceil((until - now) / 1000)) : null;
  const server = state.servers.find((s) => s.id === live.serverId);
  const title = signInWords(live.asks, server?.name ?? "a server");
  const touch = kind === "touch";
  // his key is wherever the server is reached from: said where that is not home itself
  const at = server?.reachFrom && (touch || kind === "pin") ? `Plugged into ${computerInLine(server.reachFrom, env)}` : null;
  const answer = (said: string | null): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    call("servers.signIn.answer", { serverId: live.serverId, ask: id, answer: said }).catch((err: unknown) => {
      // answered in another window, or its time was up: the push that takes the card away is on its way
      if (codeOf(err) === "not-found") return;
      setBusy(false);
      setError(lineOf(err));
    });
  };
  const cancel = (
    <Button type="button" size={touch ? "sm" : "default"} variant="secondary" disabled={busy} onClick={() => answer(null)}>
      Cancel
    </Button>
  );
  const label = kind === "code" ? what || "Answer" : touch ? "" : FIELD[kind];
  return (
    <div role="group" aria-label={title} data-slot="server-sign-in" className="flex min-w-0 items-start gap-2 font-sans">
      <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
        <StatusMark state="waiting" word={false} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="min-w-0 text-[13px] leading-5 font-medium text-foreground [overflow-wrap:anywhere]">{title}</span>
          {left === null ? null : <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{left} s left</span>}
        </div>
        {at ? <span className="text-xs leading-5 text-muted-foreground">{at}</span> : null}
        {/* the server's own words, never read as Docket's */}
        {kind === "code" && what ? <span className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{what}</span> : null}
        {touch ? (
          <span className="mt-2 flex">{cancel}</span>
        ) : (
          <form
            className="mt-2 flex w-full max-w-96 flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed) answer(typed);
            }}
          >
            <Input autoFocus type="password" autoComplete="off" aria-label={label} placeholder={kind === "code" ? undefined : label} value={typed} onChange={(event) => setTyped(event.target.value)} className="min-w-40 flex-1" />
            <Button type="submit" disabled={!typed || busy}>
              <BusyLabel busy={busy} label="Sign in" />
            </Button>
            {cancel}
          </form>
        )}
        <ErrorLine error={error} />
      </div>
    </div>
  );
}
