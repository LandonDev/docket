import type { Server, ServerGroup, ServerLive, ServersState } from "@shared/contract-servers";

/** The list of servers as it is drawn: groups in his order, what each row says, what a find keeps. Pure. */

export interface GroupRows {
  /** null: the servers in no group */
  group: ServerGroup | null;
  servers: Server[];
}

/** What stands in a row's 14px slot, and the one word that matters more than its address. */
export interface RowState {
  mark: "open" | "connecting" | "needs-you" | null;
  /** in place of the address */
  word: string | null;
}

/** The codes of a login that was refused or cannot be made: the server answers, and only he can mend it. */
export const SIGN_IN_CODES: ReadonlySet<string> = new Set(["wrong-login", "no-login", "key-locked", "key-elsewhere", "needs-openssh"]);
/** The server, or the way to it, does not answer. */
export const OFFLINE_CODES: ReadonlySet<string> = new Set(["unreachable", "timed-out", "dropped"]);

export function rowState(live: ServerLive | undefined, asks: boolean): RowState {
  const code = live?.state === "failed" ? (live.error?.code ?? "unreachable") : null;
  if (code === "host-key-changed") return { mark: "needs-you", word: "Key changed" };
  const word = code === null ? null : SIGN_IN_CODES.has(code) ? "Can't sign in" : OFFLINE_CODES.has(code) ? "Offline" : "Failed";
  if (asks) return { mark: "needs-you", word };
  return { mark: live?.state === "ready" ? "open" : live?.state === "connecting" ? "connecting" : null, word };
}

const spread = (server: Server, group: string): string => `${server.name}\n${server.host}\n${server.user}@${server.host}:${server.port}\n${group}`.toLowerCase();

/** Every word he typed is somewhere in its name, its address, its login or its group. */
export function findsServer(server: Server, group: string, query: string): boolean {
  const text = spread(server, group);
  return query.trim().toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** The groups with what is in them. While he finds, one with nothing in it is not shown. */
export function groupRows(state: Pick<ServersState, "groups" | "servers">, query = ""): GroupRows[] {
  const finding = query.trim() !== "";
  const known = new Set(state.groups.map((g) => g.id));
  const by = new Map<string | null, Server[]>([[null, []], ...state.groups.map((g): [string, Server[]] => [g.id, []])]);
  const names = new Map(state.groups.map((g) => [g.id, g.name]));
  for (const server of state.servers) {
    const id = server.groupId && known.has(server.groupId) ? server.groupId : null;
    if (!finding || findsServer(server, id ? names.get(id)! : "", query)) by.get(id)!.push(server);
  }
  const inOrder = <T extends { position: number }>(rows: T[]): T[] => [...rows].sort((a, b) => a.position - b.position);
  const out: GroupRows[] = inOrder(state.groups).map((group) => ({ group, servers: inOrder(by.get(group.id)!) }));
  out.push({ group: null, servers: inOrder(by.get(null)!) });
  return out.filter((g) => g.servers.length || (g.group && !finding));
}

/**
 * The fewest new positions that put rows in an order: they share out the ones they have, so the rows between two places
 * are all that is written.
 */
export function renumber(rows: readonly { id: string; position: number }[], order: readonly string[]): { id: string; position: number }[] {
  const now = new Map(rows.map((r) => [r.id, r.position]));
  const free = order.map((id) => now.get(id) ?? 0).sort((a, b) => a - b);
  // two in one place would keep the order they had
  for (let i = 1; i < free.length; i++) if (free[i]! <= free[i - 1]!) free[i] = free[i - 1]! + 1;
  return order.map((id, i) => ({ id, position: free[i]! })).filter((r) => now.get(r.id) !== r.position);
}

/** `id` before or after `at` in a list, in it already or not. */
export function placed(order: readonly string[], id: string, at: string, after: boolean): string[] {
  const rest = order.filter((x) => x !== id);
  const to = rest.indexOf(at);
  return to < 0 ? [...rest, id] : [...rest.slice(0, to + (after ? 1 : 0)), id, ...rest.slice(to + (after ? 1 : 0))];
}

export const addressOf = (server: Pick<Server, "host" | "port" | "user">): string => {
  const host = server.host.includes(":") && !server.host.startsWith("[") ? `[${server.host}]` : server.host;
  return `${server.user}@${host}${server.port === 22 ? "" : `:${server.port}`}`;
};
