import { useCallback, useEffect, useState } from "react";
import { machineWords, type PeerIdentity, type ReplaceRequest } from "@server/shared/hardware";
import { LOCAL_ENVIRONMENT_ID, registry } from "../connection";
import { probeDoctor } from "../tcserver/catalog";

/**
 * A copy's ask to take a computer's identity (src/main/copyChoice.ts), as the host that holds it keeps it
 * (doctor.get's `identity.peers[].request`, docs/agents/several-computers.md "A copied install"). Shown on the page of
 * the computer whose identity it is, where his Allow or Decline answers it on that host.
 */

export interface ReplaceAsk {
  /** The computer whose identity is asked for. */
  environmentId: string;
  /** The host that holds the ask, and answers Allow and Decline. */
  host: string;
  request: ReplaceRequest;
}

/** The undeclined ask for `environmentId` among what each host answered, the newest first. */
export function waitingAsk(environmentId: string, answers: { host: string; peers: PeerIdentity[] }[]): ReplaceAsk | null {
  const asks = answers.flatMap(({ host, peers }) =>
    peers.filter((p) => p.environmentId === environmentId && p.request && !p.request.declinedAt).map((p) => ({ environmentId, host, request: p.request! })),
  );
  return asks.sort((a, b) => b.request.at - a.request.at)[0] ?? null;
}

export const replaceAskWords = (request: ReplaceRequest): string => `${machineWords(request)} asks to take this computer’s identity.`;

const peersOf = (doctor: unknown): PeerIdentity[] => {
  const peers = (doctor as { identity?: { peers?: unknown } }).identity?.peers;
  return Array.isArray(peers) ? (peers as PeerIdentity[]) : [];
};

/** The ask waiting for one computer, read from every host this window reaches; `reread` asks again after an answer. */
export function useReplaceAsk(environmentId: string, ask = true): { ask: ReplaceAsk | null; reread: () => void } {
  const [found, setFound] = useState<{ environmentId: string; ask: ReplaceAsk | null }>({ environmentId, ask: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    // This window's own server and every host whose link is open; a host out of reach is not asked.
    const linked = registry.environmentsSnapshot().filter((e) => e.id !== LOCAL_ENVIRONMENT_ID && registry.statusOf(e.id).transport === "open");
    const hosts = [LOCAL_ENVIRONMENT_ID, ...linked.map((e) => e.id)];
    void Promise.all(
      hosts.map((host) =>
        probeDoctor(host, { force: turn > 0 }).then(
          (doctor) => ({ host, peers: peersOf(doctor) }),
          // A host out of reach holds nothing this page can answer.
          () => ({ host, peers: [] }),
        ),
      ),
    ).then((answers) => {
      if (live) setFound({ environmentId, ask: waitingAsk(environmentId, answers) });
    });
    return () => {
      live = false;
    };
  }, [environmentId, ask, turn]);
  const reread = useCallback(() => setTurn((n) => n + 1), []);
  return { ask: ask && found.environmentId === environmentId ? found.ask : null, reread };
}
