import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { computerSessionsStore, previewContext, startComputerSessions } from "./computerSessions";
import { computerTiles, findComputer, tileId, type ComputerTile } from "./computers";
import { threadRoot } from "./devServers";
import { useScreenMachines } from "./screenMachines";
import { screenTile, useScreensState } from "./screens";
import { sessionStore, useSessionMetas } from "./tcserver/store";
import { hostName } from "./threadResources";

/**
 * The tiles Screens, full screen and the pop-out show, live: lib/computers.ts's driven tiles and a whole screen's tile
 * for every computer Screens lists. Apart from computers.ts, which the rail's mark loads in the first paint: the watch
 * rule's module (lib/screenMachines.ts) reaches the capabilities and Work's contract, so only these lazy surfaces load it.
 */

/**
 * Every computer being driven now, and the whole screen of every computer Screens lists (lib/screenMachines.ts, never
 * at /ui), live. A screen's tile opens nothing by being here: only the place that draws its picture asks for a stream.
 */
export function useComputers(): ComputerTile[] {
  useEffect(startComputerSessions, []);
  const byHost = useStore(computerSessionsStore, (s) => s.byHost);
  const screens = useScreensState();
  const machines = useScreenMachines();
  const metas = useSessionMetas();
  // only the titles of threads that drive something matter: the same string while none of them changed
  const titles = useMemo(() => {
    const driven = new Set(Object.values(byHost).flatMap((rows) => rows.map((r) => r.threadId)));
    return new Map(metas.filter((m) => driven.has(m.id)).map((m) => [tileId(m.environmentId ?? LOCAL_ENVIRONMENT_ID, m.id), m.title ?? null] as const));
  }, [byHost, metas]);
  const key = [...titles].map(([id, title]) => `${id}\n${title ?? ""}`).join("\0");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the titles' content
  const driven = useMemo(
    () => computerTiles(byHost, (host, thread) => titles.get(tileId(host, thread)) ?? null, hostName, previewContext(), (id) => threadRoot(id, (t) => sessionStore.metaOf(t)?.parentId)),
    [byHost, key],
  );
  return useMemo(() => (machines.length ? [...driven, ...machines.map((env) => screenTile(env, machineName(env), screens))] : driven), [driven, machines, screens]);
}

/** A computer's own name, as its row and its bar say it ("Mac mini"), never a line's lower case. */
export const machineName = (env: string): string => registry.environment(env)?.name ?? hostName(env);

/** One tile by its host and thread, or null once nothing drives it. */
export function useComputer(host: string, threadId: string): ComputerTile | null {
  const tiles = useComputers();
  return findComputer(tiles, host, threadId, threadRoot(threadId, (t) => sessionStore.metaOf(t)?.parentId));
}

