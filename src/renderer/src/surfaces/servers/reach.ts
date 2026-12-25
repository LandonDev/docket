import { useMemo } from "react";
import type { Server, ServerPatch, ServersState } from "@shared/contract-servers";
import type { Choice } from "../../components/choice-select";
import { LOCAL_ENVIRONMENT_ID, WEB_ENVIRONMENT_ID, useEnvironmentStatus, useEnvironments } from "../../lib/connection";
import { useComputerNames } from "../../lib/settings/computerName";
import { servers } from "../../lib/servers";

/** The choices a server's connection is made of, the same where one is added and where one is changed. */
export const HOME = "";
export const PASSWORD = "password";
export const OPENSSH = "openssh";
export const NONE = "";

/** The computers that may hold a connection: home first, as "", then his other ones. A given one never does. */
export function useReach(env: string): Choice<string>[] {
  const named = useComputerNames();
  const hello = useEnvironmentStatus(env)?.lastHello;
  const all = useEnvironments();
  const kinds = hello?.kinds;
  const homeId = hello?.environmentId ?? env;
  return useMemo(() => {
    const ids = Object.entries(kinds ?? {}).flatMap(([id, { kind }]) => (kind === "giver" || kind === "own" || kind === "admin" ? [id] : []));
    const said = new Map(all.map((e) => [e.id, e.name]));
    return [{ value: HOME, label: named(env).name }, ...ids.filter((id) => id !== homeId && id !== env && id !== LOCAL_ENVIRONMENT_ID && id !== WEB_ENVIRONMENT_ID).map((id) => ({ value: id, label: named(id, said.get(id)).name }))];
  }, [all, env, homeId, kinds, named]);
}

/** A key signs in from the computer that holds it, so only those kept where the server is reached from are offered. */
export const signIns = (state: ServersState, reach: string): Choice<string>[] => [
  ...state.keys.filter((k) => (k.heldAt ?? HOME) === reach).map((k) => ({ value: k.id, label: k.name, group: "Keys" })),
  { value: PASSWORD, label: "Password", group: "Other" },
  { value: OPENSSH, label: "SSH agent or hardware key", group: "Other" },
];
export const authOf = (signIn: string, was?: Server["auth"]): NonNullable<ServerPatch["auth"]> =>
  signIn === PASSWORD ? { by: "password" } : signIn === OPENSSH ? { by: "openssh", configHost: was?.by === "openssh" ? was.configHost : null } : { by: "key", keyId: signIn };
export const signInOf = (auth: Server["auth"]): string => (auth.by === "key" ? auth.keyId : auth.by);

/** The servers one may be reached through: not itself, and none that goes through it. */
export function jumps(state: ServersState, reach: string, self?: string): Choice<string>[] {
  const through = (s: Server | undefined, seen = 0): boolean => !!s && seen < 20 && (s.id === self || through(state.servers.find((x) => x.id === s.via), seen + 1));
  return [{ value: NONE, label: "None" }, ...state.servers.filter((s) => (s.reachFrom ?? HOME) === reach && !(self && through(s))).map((s) => ({ value: s.id, label: s.name }))];
}

/** The group he named, made if there is none; null for no name. */
export async function groupNamed(name: string): Promise<string | null> {
  const asked = name.trim();
  if (!asked) return null;
  const had = servers.now()?.groups.find((g) => g.name.toLowerCase() === asked.toLowerCase());
  return had?.id ?? (await servers.call("servers.group.save", { name: asked })).id;
}
