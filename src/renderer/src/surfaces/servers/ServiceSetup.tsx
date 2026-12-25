/** What this computer needs before Servers works: one line and its one act (docs/agents/servers.md "The process"). */
import { useEffect, useState } from "react";
import type { ServersServiceState } from "@shared/contract-servers";
import { ErrorLine } from "../../chrome/ConfirmDialog";
import { BusyLabel, Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { registry } from "../../lib/connection/registry";
import { CopyLine } from "./ChangedKey";
import type { ServersPartProps } from "./parts";
import { computerInLine, lineOf } from "./said";

/** Root on the box installs it, so the act is his, once (scripts/box/86-docket-servers.sh). */
const BOX_COMMAND = "scripts/box/apply.sh --from 86 --through 86";

type Face = { title: string; line?: string; command?: string; act?: string };
export function setupFace(why: string | null, on: { name: string; headless: boolean }): Face {
  // home is another computer, and this window asked the wrong one: nothing to set up here
  if (why && /^Servers is kept on /.test(why)) return { title: why.replace(/\.$/, "") };
  if (on.headless) return { title: `Servers is not set up on ${on.name}`, line: "Run this once on your Mac, in a checkout of Docket:", command: BOX_COMMAND };
  return { title: "Servers is not set up on this computer", act: "Set up" };
}

/** Stands in the page's place while there is no service. One that starts, is away or waits for an update is the page's own line. */
export function ServiceSetup({ env, service, call }: { env: string; service: ServersServiceState; call: ServersPartProps["call"] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // home looks for its service only when it is asked: here, and as he comes back from the terminal he set it up in. The page then turns by home's push.
  useEffect(() => {
    const ask = () => void call("servers.state", {}).catch(() => undefined);
    ask();
    window.addEventListener("focus", ask);
    return () => window.removeEventListener("focus", ask);
  }, [call]);
  const setUp = () => {
    setBusy(true);
    setError(null);
    call("servers.service.restart", {})
      .catch((err: unknown) => setError(lineOf(err)))
      .finally(() => setBusy(false));
  };
  const face = setupFace(service.why, { name: computerInLine(null, env), headless: !!registry.statuses().get(env)?.lastHello?.build?.headless });
  return (
    <Empty className={face.command ? "max-w-md" : undefined}>
      <EmptyHeader className={face.command ? "max-w-md" : undefined}>
        <EmptyTitle>{face.title}</EmptyTitle>
        {face.line ? <EmptyDescription>{face.line}</EmptyDescription> : null}
      </EmptyHeader>
      {face.command || face.act ? (
        <EmptyContent>
          {face.command ? <CopyLine text={face.command} label="Copy the command" /> : null}
          {face.act ? (
            <Button size="sm" disabled={busy} onClick={setUp}>
              <BusyLabel busy={busy} label={face.act} />
            </Button>
          ) : null}
          <ErrorLine error={error} />
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
