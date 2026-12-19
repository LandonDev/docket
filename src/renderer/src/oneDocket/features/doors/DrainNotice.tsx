import { useEffect } from "react";
import { useStore } from "zustand";
import type { HostFacts } from "@shared/hostFacts";
import { drainLine, drainOf, drainShort } from "@shared/updateDrain";
import { RefreshCw } from "../../../chrome/icons";
import { RailRow } from "../../../chrome/RailRow";
import { LOCAL_ENVIRONMENT_ID } from "../../../lib/connection/registry";
import { ensureHostFeed, hostFactsStore } from "../../../lib/hostFacts";
import { hostStateNow } from "../../../lib/hostState";
import { shell } from "../../../stores/shell";

/**
 * A computer this window holds that drains before an update (docs/agents/linux-agent-host.md "The drain before a
 * restart"): one quiet line each, named for any computer but the window's own. The side column fits "Updating the box in
 * 2 min"; the whole sentence ("Updating the box after 3 threads reach a stopping point, within 2 minutes") is
 * its tooltip and what a screen reader says. It leaves when the computer comes back
 * (its next facts say no drain) or the window's link to it closes. A press opens the Computers place.
 */
export function drainLines(facts: Readonly<Record<string, HostFacts>>, nameOf: (linkId: string) => string | null): { short: string; line: string }[] {
  const out: { short: string; line: string }[] = [];
  for (const [linkId, part] of Object.entries(facts)) {
    const fact = drainOf(part as Record<string, unknown>);
    if (!fact) continue;
    const own = linkId === LOCAL_ENVIRONMENT_ID;
    const name = own ? undefined : (nameOf(linkId) ?? "a computer");
    out.push({ short: drainShort(fact, name), line: drainLine(fact, name) });
  }
  return out;
}

const nameOf = (linkId: string): string | null => hostStateNow(linkId)?.name ?? null;

// One string, so the row re-renders when a line's words change and never on another part's move.
const select = (s: { facts: Readonly<Record<string, HostFacts>> }): string =>
  drainLines(s.facts, nameOf).map(({ short, line }) => `${short}\t${line}`).join("\n");

export function DrainNotices() {
  useEffect(ensureHostFeed, []);
  const joined = useStore(hostFactsStore, select);
  if (!joined) return null;
  return joined.split("\n").map(row => {
    const [short, line] = row.split("\t") as [string, string];
    return <RailRow key={line} icon={RefreshCw} label={short} tooltip={line} ariaLabel={line} onClick={() => shell.openComputers("overview")} data-drain-line="" />;
  });
}
