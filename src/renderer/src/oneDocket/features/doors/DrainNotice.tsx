import { useEffect, useState } from "react";
import { useStore } from "zustand";
import type { HostFacts } from "@shared/hostFacts";
import { drainLine, drainOf, drainShort } from "@shared/updateDrain";
import { RefreshCw } from "../../../chrome/icons";
import { RailRow } from "../../../chrome/RailRow";
import { Button } from "../../../components/ui/button";
import { useEnvironmentStatus } from "../../../lib/connection";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection/registry";
import { capsMay } from "../../../lib/linkMayCore";
import { ensureHostFeed, hostFactsStore } from "../../../lib/hostFacts";
import { hostStateNow } from "../../../lib/hostState";
import { shell } from "../../../stores/shell";

/**
 * A computer this window holds that drains before an update (docs/agents/linux-agent-host.md "The drain before a
 * restart"): one quiet line each, named for any computer but the window's own. The side column fits "Updating the box in
 * 2 min"; the whole sentence ("Updating the box after 3 threads reach a stopping point, within 2 minutes") is
 * its tooltip and what a screen reader says. It leaves when the computer comes back (its next facts say no drain) or
 * the window's link to it closes. A press opens the Computers place; Restart now, while it still waits, is his skip
 * (`host.drainNow`): the update goes at once and cuts what is still running, as every restart did before.
 */
export type DrainRowFact = { linkId: string; short: string; line: string; waiting: boolean };

export function drainLines(facts: Readonly<Record<string, HostFacts>>, nameOf: (linkId: string) => string | null): DrainRowFact[] {
  const out: DrainRowFact[] = [];
  for (const [linkId, part] of Object.entries(facts)) {
    const fact = drainOf(part as Record<string, unknown>);
    if (!fact) continue;
    const own = linkId === LOCAL_ENVIRONMENT_ID;
    const name = own ? undefined : (nameOf(linkId) ?? "a computer");
    out.push({ linkId, short: drainShort(fact, name), line: drainLine(fact, name), waiting: fact.phase === "draining" });
  }
  return out;
}

const nameOf = (linkId: string): string | null => hostStateNow(linkId)?.name ?? null;

// One string, so the rows re-render when a line's words change and never on another part's move.
const select = (s: { facts: Readonly<Record<string, HostFacts>> }): string => JSON.stringify(drainLines(s.facts, nameOf));

export function DrainNotices() {
  useEffect(ensureHostFeed, []);
  const joined = useStore(hostFactsStore, select);
  const rows = JSON.parse(joined) as DrainRowFact[];
  return rows.map(row => <DrainRow key={row.linkId} row={row} />);
}

function DrainRow({ row }: { row: DrainRowFact }) {
  const [going, setGoing] = useState(false);
  // Restart now is an admin's press: a key that may not make it sees the line alone.
  const hello = useEnvironmentStatus(row.linkId === LOCAL_ENVIRONMENT_ID ? registry.primaryEnvironmentId : row.linkId).lastHello;
  const may = row.waiting && capsMay(hello, "host.drainNow");
  const now = (): void => {
    setGoing(true);
    // The computer's facts say the end (the line turns to "now"); a refusal leaves the row as it was.
    void Promise.resolve(registry.link(row.linkId)?.request("host.drainNow", {}))
      .catch(() => undefined)
      .finally(() => setGoing(false));
  };
  return (
    <RailRow
      icon={RefreshCw}
      label={row.short}
      tooltip={row.line}
      ariaLabel={row.line}
      onClick={() => shell.openComputers("overview")}
      trailingInteractive={may}
      trailing={
        may ? (
          <Button variant="ghost" size="xs" className="me-1 shrink-0 text-muted-foreground" disabled={going} onClick={now} data-drain-now="">
            Restart now
          </Button>
        ) : undefined
      }
      data-drain-line=""
    />
  );
}
