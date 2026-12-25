/** Picking servers, and a key's way onto them: one row a server, each with its own answer as it comes. */
import { useState } from "react";
import type { Server, ServerGroup } from "@shared/contract-servers";
import { Search } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { GroupInput, InputGroup } from "../../components/ui/input";
import { StatusMark, type ThreadState } from "../../components/ui/status";
import type { ServersPartProps } from "./parts";
import { lineOf } from "./said";

/** The groups in his order, then the servers in none; a group with nothing to show is left out. */
export function grouped(servers: readonly Server[], groups: readonly ServerGroup[]): { id: string; name: string; servers: Server[] }[] {
  const by = (a: { position: number; name: string }, b: { position: number; name: string }) => a.position - b.position || a.name.localeCompare(b.name);
  const known = new Set(groups.map((g) => g.id));
  return [...[...groups].sort(by).map((g) => ({ id: g.id, name: g.name, servers: servers.filter((s) => s.groupId === g.id) })), { id: "", name: "No group", servers: servers.filter((s) => !s.groupId || !known.has(s.groupId)) }]
    .map((g) => ({ ...g, servers: g.servers.sort(by) }))
    .filter((g) => g.servers.length);
}

/** The field's own words and what it finds: a name, an address, a login or a group. */
export function foundServers(servers: readonly Server[], groups: readonly ServerGroup[], query: string): Server[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return servers.filter((s) => {
    const all = `${s.name} ${s.host} ${s.user} ${groups.find((g) => g.id === s.groupId)?.name ?? ""}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
}

export function ServerPicker({ label, servers, groups, picked, onPicked }: { label: string; servers: readonly Server[]; groups: readonly ServerGroup[]; picked: readonly string[]; onPicked: (ids: string[]) => void }) {
  const [query, setQuery] = useState("");
  const shown = grouped(foundServers(servers, groups, query), groups);
  const toggle = (ids: string[], on: boolean) => onPicked(on ? [...new Set([...picked, ...ids])] : picked.filter((id) => !ids.includes(id)));
  return (
    <div role="group" aria-label={label} className="flex min-h-0 flex-col gap-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-medium text-muted-foreground">{label}</span>
        <span className="text-muted-foreground tabular-nums">{picked.length} picked</span>
      </div>
      {servers.length > 8 ? (
        <InputGroup leading={<Search aria-hidden className="size-4" />}>
          <GroupInput aria-label="Find a server" placeholder="Find a server" value={query} onChange={(event) => setQuery(event.target.value)} />
        </InputGroup>
      ) : null}
      <div className="mt-1 max-h-56 overflow-x-hidden overflow-y-auto">
        {shown.map((group) => {
          const ids = group.servers.map((s) => s.id);
          const all = ids.every((id) => picked.includes(id));
          return (
            <div key={group.id} role="group" aria-label={group.name} className="pb-2">
              <div className="flex h-7 items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                <span className="min-w-0 truncate">{group.name}</span>
                <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground" aria-label={`${all ? "None" : "All"} of ${group.name}`} onClick={() => toggle(ids, !all)}>
                  {all ? "None" : "All"}
                </Button>
              </div>
              {group.servers.map((s) => (
                <label key={s.id} className="flex h-7 min-w-0 items-center gap-2 text-[13px] leading-5 text-foreground">
                  <Checkbox checked={picked.includes(s.id)} onCheckedChange={(next) => toggle([s.id], next)} aria-label={s.name} />
                  <span className="min-w-0 truncate">{s.name}</span>
                </label>
              ))}
            </div>
          );
        })}
        {shown.length ? null : <p className="py-2 text-xs text-muted-foreground">No servers match</p>}
      </div>
    </div>
  );
}

/** One server's part in a change to several. */
export interface Place {
  serverId: string;
  state: Extract<ThreadState, "queued" | "working" | "done" | "failed">;
  /** why it failed */
  error?: string;
}
type Words = Record<Place["state"], string>;
export const INSTALL_WORDS: Words = { queued: "Waiting", working: "Installing", done: "Installed", failed: "Not installed" };
export const REPLACE_WORDS: Words = { queued: "Waiting", working: "Replacing", done: "Replaced", failed: "Not replaced" };

export function Places({ places, words, servers, onRetry }: { places: readonly Place[]; words: Words; servers: readonly Server[]; onRetry?: (serverId: string) => void }) {
  return (
    <ul className="flex max-h-80 flex-col divide-y divide-border overflow-x-hidden overflow-y-auto">
      {places.map((p) => (
        <li key={p.serverId} className="flex min-h-11 min-w-0 shrink-0 items-center gap-3 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] leading-5 text-foreground">{servers.find((s) => s.id === p.serverId)?.name ?? "A removed server"}</p>
            <StatusMark state={p.state} word={words[p.state]} className="flex max-w-full" />
            {p.error ? <p className="ps-5.5 text-xs text-pretty text-muted-foreground">{p.error}</p> : null}
          </div>
          {p.state === "failed" && onRetry ? (
            <Button size="sm" variant="secondary" onClick={() => onRetry(p.serverId)}>
              Retry
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Four at a time: a server that does not answer holds up no more than its own place. */
const AT_ONCE = 4;
export async function installOn(call: ServersPartProps["call"], keyId: string, serverIds: readonly string[], use: boolean, said: (place: Place) => void): Promise<void> {
  const left = [...serverIds];
  const next = async (): Promise<void> => {
    for (let serverId = left.shift(); serverId; serverId = left.shift()) {
      const id = serverId;
      said({ serverId: id, state: "working" });
      await call("servers.keys.install", { id: keyId, serverId: id, use }).then(
        () => said({ serverId: id, state: "done" }),
        (err: unknown) => said({ serverId: id, state: "failed", error: lineOf(err) }),
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, next));
}
export const withPlace = (all: readonly Place[], place: Place): Place[] => all.map((p) => (p.serverId === place.serverId ? place : p));
export const settled = (all: readonly Place[]): boolean => all.every((p) => p.state === "done" || p.state === "failed");
