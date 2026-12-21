import { mayOpenLane } from "@server/shared/computerKind";
import type { HostEntry } from "@server/shared/hostFacts";
import { registry, type ConnectionRegistry } from "./connection/registry";
import type { Environment, EnvironmentStatus } from "./connection/types";
import { ensureHostFeed, hostFactsStore } from "./hostFacts";

/**
 * A window sees every computer (plan one's C4, several-computers.md "A window sees every computer"). The box lists
 * his other computers (`hosts.facts`, the window's one host feed, lib/hostFacts.ts); each one this window may reach
 * joins the registry as an environment of its own whose sockets are relayed lanes through the box (`via`: the
 * box's saved routes and key, `host=<id>` on the URL; docs/box.md "The relay"). The rail, the launch mirror, search,
 * read marks and Load then take it as any linked host. Who may: the giver's window, every computer; an `own`
 * computer's, the giver and the other `own` ones; a given or managed computer's, none (`mayOpenLane`).
 *
 * A computer stays while the box is out of reach: only the box's answer, its key or its removal drops one, so a
 * blip clears nothing. Closed relayed lanes pause while the carrier box itself is not open (preventing ticket
 * storms while the box is down or connecting) and while the box's current or last known word says the computer's
 * link is down (the box would refuse each dial with a 503, a ticket minted for it, every 2 s in every visible
 * window). Once the carrier reopens, computers that were up (or have no prior word yet) unpause and redial at
 * once without waiting behind `hosts.facts`, while any computer last seen down stays paused until the box says it
 * came back. Live relayed sessions stay open when paused. The phone does the same (EnvironmentClient.applyRelayState).
 */

/** A far computer as the registry holds it: the box's routes and key under the computer's own id. */
export function relayedEnvironment(box: Environment, row: Pick<HostEntry, "environmentId" | "name" | "platform">): Environment {
  return {
    id: row.environmentId,
    name: row.name,
    routes: box.routes,
    credentialRef: box.credentialRef,
    ...(box.keyId !== undefined ? { keyId: box.keyId } : {}),
    ...(row.platform && row.platform !== "unknown" ? { platform: row.platform } : {}),
    via: box.id,
  };
}

type Rows = Readonly<Record<string, Readonly<Record<string, HostEntry>>>>;

export type FarPlan = { add: Environment[]; remove: string[] };

/**
 * What the registry should gain and lose. `environments` is what it holds; `rows` the computers each link lists (a
 * link with no entry has not answered since it opened); `ids` each link's own computer; `statusOf` a link's hello.
 * A computer this window already reaches by a link of its own is never relayed, and the first box by id that lists
 * one carries it.
 */
export function planFarHosts(
  environments: readonly Environment[],
  rows: Rows,
  ids: Readonly<Record<string, string>>,
  statusOf: (id: string) => EnvironmentStatus,
): FarPlan {
  const direct = new Set<string>();
  for (const e of environments) {
    if (e.via) continue;
    direct.add(e.id);
    const said = statusOf(e.id).lastHello?.environmentId;
    if (said) direct.add(said);
  }
  for (const [link, id] of Object.entries(ids)) if (!environments.find((e) => e.id === link)?.via) direct.add(id);
  const boxes = environments.filter((e) => !e.via && e.credentialRef && e.routes.some((r) => r.credential === "key")).sort((a, b) => a.id.localeCompare(b.id));
  const wanted = new Map<string, Environment>();
  const known = new Set<string>();
  for (const box of boxes) {
    const listed = rows[box.id];
    if (!listed) continue;
    known.add(box.id);
    const caps = statusOf(box.id).lastHello?.caps ?? [];
    for (const row of Object.values(listed)) {
      if (direct.has(row.environmentId) || wanted.has(row.environmentId) || !mayOpenLane(caps, row.kind)) continue;
      wanted.set(row.environmentId, relayedEnvironment(box, row));
    }
  }
  const boxIds = new Set(boxes.map((b) => b.id));
  const add: Environment[] = [];
  const remove: string[] = [];
  const held = new Map(environments.filter((e) => e.via).map((e) => [e.id, e]));
  for (const [id, env] of held) {
    const want = wanted.get(id);
    // A box out of reach says nothing new: what it carried stays until it answers again.
    if (!want && boxIds.has(env.via!) && !known.has(env.via!)) continue;
    if (!want) remove.push(id);
    else if (!sameLane(env, want)) add.push({ ...want, name: env.name });
  }
  for (const [id, env] of wanted) if (!held.has(id)) add.push(env);
  return { add, remove };
}

function sameLane(a: Environment, b: Environment): boolean {
  return (
    a.via === b.via &&
    a.credentialRef === b.credentialRef &&
    a.keyId === b.keyId &&
    a.platform === b.platform &&
    a.routes.length === b.routes.length &&
    a.routes.every((r, i) => r.url === b.routes[i].url && r.kind === b.routes[i].kind)
  );
}

let running: (() => void) | null = null;

/** Keeps the registry's far computers in step with the box's list. Desktop windows only; idempotent. */
export function startFarHosts(target: ConnectionRegistry = registry): () => void {
  if (running) return running;
  ensureHostFeed();
  let busy = false;
  const step = (): void => {
    if (busy) return;
    busy = true;
    try {
      const s = hostFactsStore.getState();
      const plan = planFarHosts(target.environmentsSnapshot(), s.rows, s.ids, (id) => target.statusOf(id));
      // Pause closed relayed lanes while their carrier is not open, or while the carrier's current or last known
      // word says the computer is down (a live relayed session stays open when paused). Once the carrier reopens,
      // computers that were up redial immediately without waiting behind second-phase hosts.facts.
      const pausedFor = (env: Environment): boolean => {
        const via = env.via;
        if (!via) return false;
        if (target.statusOf(via).transport !== "open") return true;
        const row = s.rows[via]?.[env.id];
        if (row) return row.link === "down";
        return s.lastLinks[via]?.[env.id] === "down";
      };
      for (const id of plan.remove) target.remove(id);
      for (const env of plan.add) target.add(env, { paused: pausedFor(env) });
      for (const env of target.environmentsSnapshot()) if (env.via) target.setPaused(env.id, pausedFor(env));
    } finally {
      busy = false;
    }
  };
  const offs = [hostFactsStore.subscribe(step), target.subscribe(step)];
  step();
  running = () => {
    offs.forEach((off) => off());
    running = null;
  };
  return running;
}
