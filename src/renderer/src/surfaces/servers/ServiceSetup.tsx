/** What this computer needs before Servers works: one line and its one act (docs/agents/servers.md "The process"). */
import { useState } from "react";
import type { ServersServiceState } from "@shared/contract-servers";
import { ErrorLine } from "../../chrome/ConfirmDialog";
import { BusyLabel, Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Spinner } from "../../components/ui/spinner";
import { registry } from "../../lib/connection/registry";
import { CopyLine } from "./ChangedKey";
import type { ServersPartProps } from "./parts";
import { computerInLine, countOf, lineOf } from "./said";

/** Root on the box installs it, so the act is his, once (scripts/box/86-docket-servers.sh). */
const BOX_COMMAND = "scripts/box/apply.sh --from 86 --through 86";

type Face = { title: string; line?: string; command?: string; act?: string; waits?: boolean };
export function setupFace(service: ServersServiceState, on: { name: string; headless: boolean }): Face | null {
  switch (service.state) {
    case "ready":
      return null;
    case "starting":
      return { title: "Starting Servers", waits: true };
    case "absent":
      return on.headless ? { title: `Servers is not set up on ${on.name}`, line: "Run this once on your Mac, in a checkout of Docket:", command: BOX_COMMAND } : { title: `Servers is not set up on ${on.name}`, act: "Set up" };
    case "away":
      return { title: "Servers is not answering", line: "Docket is trying again.", act: "Restart it" };
    case "old":
      // a service newer than this Docket waits for Docket's own update, which is not this page's act
      return /newer than this Docket/.test(service.why ?? "") ? { title: "Update Docket", line: "Servers is newer than this Docket." } : { title: "Servers needs an update", line: "Its open terminals and commands end.", act: "Update" };
  }
}

function useRestart(call: ServersPartProps["call"]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const restart = () => {
    setBusy(true);
    setError(null);
    call("servers.service.restart", {}).then(
      () => setBusy(false),
      (err: unknown) => {
        setBusy(false);
        setError(lineOf(err));
      },
    );
  };
  return { busy, error, restart };
}

/** Stands in the page's place while the service is not ready; null once it is. */
export function ServiceSetup({ env, service, call }: { env: string; service: ServersServiceState; call: ServersPartProps["call"] }) {
  const { busy, error, restart } = useRestart(call);
  const face = setupFace(service, { name: computerInLine(null, env), headless: !!registry.statuses().get(env)?.lastHello?.build?.headless });
  if (!face) return null;
  return (
    <Empty className={face.command ? "max-w-md" : undefined}>
      <EmptyHeader className={face.command ? "max-w-md" : undefined}>
        <EmptyTitle className="flex items-center gap-2">
          {face.waits ? <Spinner aria-hidden /> : null}
          {face.title}
        </EmptyTitle>
        {face.line ? <EmptyDescription>{face.line}</EmptyDescription> : null}
      </EmptyHeader>
      {face.command || face.act ? (
        <EmptyContent>
          {face.command ? <CopyLine text={face.command} label="Copy the command" /> : null}
          {face.act ? (
            <Button size="sm" disabled={busy} onClick={restart}>
              <BusyLabel busy={busy} label={face.act} />
            </Button>
          ) : null}
          <ErrorLine error={error} />
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

/** What ends when a waiting update is put in now, or null while none waits. */
export function openNow(state: ServersPartProps["state"]): string | null {
  if (state.service.state !== "ready" || !state.service.updateWaits) return null;
  const terminals = state.terminals.filter((t) => t.state === "open").length;
  const runs = state.runs.filter((r) => r.state === "running").length;
  const copies = state.transfers.filter((t) => t.state === "running" || t.state === "queued").length;
  return [terminals && countOf(terminals, "terminal"), runs && countOf(runs, "command"), copies && (copies === 1 ? "1 copy" : `${copies} copies`)].filter(Boolean).join(", ");
}

/** The line of a ready service whose update waits for what is open: it says what would end, and puts it in on his press. */
export function ServiceUpdate({ state, call }: Pick<ServersPartProps, "state" | "call">) {
  const { busy, error, restart } = useRestart(call);
  const open = openNow(state);
  if (open === null) return null;
  return (
    <div role="status" className="flex min-h-9 shrink-0 items-center gap-3 border-b border-border px-3 py-1 text-[13px] leading-5 text-muted-foreground">
      <span className="min-w-0 flex-1 text-pretty">{error ?? (open ? `An update to Servers waits. It ends ${open}.` : "An update to Servers waits.")}</span>
      <Button size="xs" variant="secondary" disabled={busy} onClick={restart}>
        <BusyLabel busy={busy} label="Update now" />
      </Button>
    </div>
  );
}
