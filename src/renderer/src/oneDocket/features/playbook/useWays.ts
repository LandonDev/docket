import { useEffect, useRef } from "react";
import type { PlaybookPage } from "@shared/playbook/page";
import { LOCAL_ENVIRONMENT_ID, registry, useEnvironmentStatuses, useEnvironments } from "../../../lib/connection";
import { useHostRead, type HostRead } from "../../../lib/connection/hostRead";
import { capsMay } from "../../../lib/linkMay";
import { hostLink, hostRequest } from "../../../surfaces/settings/parts/hostRpc";
import type { WorkspaceIdentity, WorkspaceTab } from "../../identity";
import { learnedPort, type LearnedHere, type Offered } from "./learnedPort";
import { EVERYWHERE, levelsOf, offeredParts, type Level, type Pages } from "./ways";

/**
 * "Your ways" as the window reads and writes it (docs/agents/master-playbook.md "His page in the window"). The page
 * asks one computer, the home of his playbook: the box when this window has its own link to it, else this window's
 * own server, which forwards a write to the box itself. Each part is read with `playbook.get`; what past batches did
 * and what the app offers come through `learnedPort` from the same computer, the offers for the parts that computer holds. Every write is his press in this window
 * (the host checks it, playbook/press.ts) and answers the part as the computer now holds it, which replaces that part
 * alone here.
 */

export type Ways = {
  levels: Level[];
  /** Each part as the computer holds it; undefined until every part has answered. */
  pages: HostRead<Pages>;
  /** Null for a page open outside every workspace: nothing was learned there. */
  learned: HostRead<LearnedHere> | null;
  /** The parts as they stand this instant, a write just answered included: what the next write is made from. */
  now: () => Pages | undefined;
  /** This window's key may write his page; without it the page is read alone. */
  mayWrite: boolean;
  /** One part written whole; resolves once the computer took it. */
  write: (level: Level, page: PlaybookPage | null) => Promise<void>;
  /** One line added at a part's end by the computer (it names the line and refuses a second copy). */
  add: (level: Level, text: string, reach: "master" | "batch") => Promise<void>;
  /** His press on an offered line: added to the part it was offered for (one the home computer holds, `offeredParts`), or dismissed. */
  decide: (offered: Offered, decision: "add" | "dismiss") => Promise<void>;
};

type Got = { page: PlaybookPage | null };

/** The computer that holds his playbook, as this window names it: the box over this window's own link, else this window's server. */
function homeOf(identity: WorkspaceIdentity, open: (environmentId: string) => boolean): string {
  const box = identity.boxHost;
  if (box) {
    for (const env of registry.environments()) {
      if (!env.via && identity.wireHost(env.id) === box && open(env.id)) return env.id;
    }
  }
  return registry.primaryEnvironmentId ?? LOCAL_ENVIRONMENT_ID;
}

export function useWays(identity: WorkspaceIdentity, tab: WorkspaceTab | null): Ways {
  const statuses = useEnvironmentStatuses();
  const environments = useEnvironments();
  const open = (environmentId: string): boolean => statuses.get(environmentId)?.transport === "open";
  const home = homeOf(identity, open);
  const reachable = environments.filter((env) => !env.via && open(env.id)).map((env) => env.id);
  const levels = levelsOf(tab, home, reachable);
  const link = hostLink(home);
  const key = levels.map((level) => `${level.environmentId}\n${level.workspaceId ?? ""}`).join("\n\n");

  const pages = useHostRead<Pages>(
    link,
    async () => {
      const got = await Promise.all(levels.map((level) => hostRequest<Got>(level.environmentId, "playbook.get", { workspaceId: level.workspaceId })));
      return Object.fromEntries(levels.map((level, i) => [level.id, got[i].page]));
    },
    key,
  );
  const mayWrite = capsMay(statuses.get(home)?.lastHello, "playbook.set");
  const offeredFor = offeredParts(levels);
  const here = offeredFor.map((level) => level.workspaceId!);
  const port = tab ? learnedPort(home, tab.key, here, mayWrite) : null;
  const learned = useHostRead<LearnedHere>(tab ? link : null, () => port!.read(), `${home}\n${tab?.key ?? ""}\n${mayWrite}\n${here.join("\n")}`);

  // A write's answer replaces its part in what the page holds now, not in what the press saw: two writes in a row
  // (a line moved between parts, two proposals dismissed) each keep the other's.
  const held = useRef<Pages | undefined>(pages.value);
  const offered = useRef<LearnedHere | undefined>(learned.value);
  useEffect(() => {
    held.current = pages.value;
    offered.current = learned.value;
  });
  const took = (level: Level, page: PlaybookPage | null): void => {
    if (!held.current) return;
    held.current = { ...held.current, [level.id]: page };
    pages.set(held.current);
  };
  return {
    levels,
    pages,
    learned: tab ? learned : null,
    now: () => held.current,
    mayWrite,
    write: async (level, page) => {
      const { page: now } = await hostRequest<Got>(level.environmentId, "playbook.set", { workspaceId: level.workspaceId, page });
      took(level, now);
    },
    add: async (level, text, reach) => {
      const { page: now } = await hostRequest<Got>(level.environmentId, "playbook.addLine", { workspaceId: level.workspaceId, text, reach });
      took(level, now);
    },
    decide: async (one, decision) => {
      // The line is its own part's: one the home computer holds, never everywhere's and never a part kept elsewhere.
      const level = offeredFor.find((part) => part.workspaceId === one.workspaceId);
      if (!level) throw new Error("This line cannot be added from here.");
      const now = await port!.decide(one, decision);
      if (decision === "add") took(level, now);
      if (!offered.current) return;
      offered.current = { ...offered.current, offered: offered.current.offered.filter((other) => other.id !== one.id) };
      learned.set(offered.current);
    },
  };
}
