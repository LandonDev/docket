import type { Server, ServersAnswer, ServersMethod, ServersParams, ServerTest } from "@shared/contract-servers";
import { codeOf, wordsOf } from "../../lib/servers";
import type { Entry } from "./entries";
import { authOf, OPENSSH, PASSWORD } from "./reach";

/**
 * Adding servers: each is saved, then tried, a few at a time, and its answer kept beside it. The service tries a saved
 * server alone (`servers.test`), so one that fails is there until he says not to keep it.
 */
export interface Adding {
  entry: Entry;
  name: string;
  /** null while it is not saved, or could not be */
  id: string | null;
  state: "waiting" | "trying" | "ok" | "failed" | "had";
  code: string | null;
  words: string | null;
}
export interface Common {
  user: string;
  groupId: string | null;
  /** a key's id, `password` or `openssh` */
  signIn: string;
  password: string;
  reachFrom: string | null;
  /** the server this one is reached through */
  via(entry: Entry): string | null;
}
type Call = <M extends ServersMethod>(method: M, params: ServersParams<M>) => Promise<ServersAnswer<M>>;
type Said = Partial<Pick<Adding, "id" | "state" | "code" | "words">>;

const AT_ONCE = 6;
const answer = (test: ServerTest): Said => (test.ok ? { state: "ok", code: null, words: null } : { state: "failed", code: test.error?.code ?? null, words: test.error?.words ?? "It did not answer." });
const refused = (err: unknown): Said => ({ state: "failed", code: codeOf(err), words: wordsOf(err) });

export const nameFor = (entry: Entry): string => (entry.name ?? entry.host).slice(0, 80);
/** One he has already, at the same address with the same login. */
export const had = (servers: readonly Server[], entry: Entry, user: string): Server | undefined =>
  servers.find((s) => s.host.toLowerCase() === entry.host.toLowerCase() && s.port === (entry.port ?? 22) && s.user === (entry.user ?? user));

export const rowsFor = (entries: readonly Entry[], servers: readonly Server[], user: string): Adding[] =>
  entries.map((entry) => {
    const held = had(servers, entry, user);
    return { entry, name: held?.name ?? nameFor(entry), id: held?.id ?? null, state: held ? "had" : "waiting", code: null, words: null };
  });

/** Saves and tries them all; `say` hears each one's news. */
export async function addAll(rows: readonly Adding[], common: Common, call: Call, say: (index: number, said: Said) => void): Promise<void> {
  const left = rows.flatMap((row, index) => (row.state === "waiting" ? [{ row, index }] : []));
  // in his order, whichever answers first
  for (const { row, index } of left) {
    try {
      const { entry } = row;
      const saved = await call("servers.save", {
        patch: { name: row.name, host: entry.host, port: entry.port ?? 22, user: entry.user ?? common.user, auth: authOf(common.signIn), groupId: common.groupId, reachFrom: common.reachFrom, via: common.via(entry) },
      });
      row.id = saved.id;
      say(index, { id: saved.id, state: "trying" });
    } catch (err) {
      say(index, refused(err));
    }
  }
  const saved = left.filter(({ row }) => row.id);
  const one = async (): Promise<void> => {
    for (let next = saved.shift(); next; next = saved.shift()) {
      const id = next.row.id!;
      try {
        if (common.signIn === PASSWORD) await call("servers.secret.set", { of: { at: "server", id }, secret: common.password, keep: true });
        say(next.index, answer(await call("servers.test", { id })));
      } catch (err) {
        say(next.index, refused(err));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, saved.length) }, one));
}

export async function tryAgain(id: string, call: Call): Promise<Said> {
  return call("servers.test", { id }).then(answer, refused);
}

/**
 * Signs in once with a password. Where he picked a key, the password is used to put that key on the server and is not
 * kept: from then on the key signs in.
 */
export async function withPassword(id: string, password: string, signIn: string, call: Call): Promise<Said> {
  const key = signIn !== PASSWORD && signIn !== OPENSSH ? signIn : null;
  const back = (): Promise<unknown> => (key ? call("servers.save", { id, patch: { auth: { by: "key", keyId: key } } }).catch(() => undefined) : Promise.resolve());
  try {
    await call("servers.save", { id, patch: { auth: { by: "password" } } });
    await call("servers.secret.set", { of: { at: "server", id }, secret: password, keep: true });
    const said = answer(await call("servers.test", { id }));
    if (said.state !== "ok") {
      await back();
      return said;
    }
    if (key) {
      await call("servers.keys.install", { id: key, serverId: id, use: true });
      await call("servers.secret.set", { of: { at: "server", id }, secret: null, keep: false });
    }
    return said;
  } catch (err) {
    await back();
    return refused(err);
  }
}
