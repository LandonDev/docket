import type { FsPathInfo } from "@shared/contract-fsgit";
import { computerSlug } from "@shared/linkOpens";
import { NOT_RELAYED } from "../connection/link";

/**
 * Where the thing a link names is, among his computers (docs/agents/several-computers.md "A link in a thread opens
 * where he sits"). Pure but for `deps`: each computer is asked for the path by the read its fence allows.
 */

export type LinkPlace = {
  path: string;
  /** The computer the link's own words name (`file://macbook-pro/…`): it alone is asked first. */
  named?: string;
  /** The computer the thread runs on. */
  threadHost?: string;
  /** The Mac the thread's bridge reaches. */
  bridgeMac?: string;
  /** The path is the thread's own: relative to its folder, inside it, in a project of its host, or in a row of its tools. */
  threads?: boolean;
};

/** What one computer answered. `silent`: not reached. `old`: its Docket, or the box's, does not carry the question yet. `refused`: its fence's own words. */
export type LinkAnswer = { host: string } & ({ is: "here"; info: FsPathInfo } | { is: "missing" } | { is: "silent" } | { is: "old" } | { is: "refused"; words: string });
export type Found = { host: string; path: string; name: string; size: number; isDir: boolean };

export type FindDeps = {
  /** This window's own computer. */
  primary: string;
  /** Every computer this window reaches, itself among them. */
  computers(): readonly { id: string; name: string; platform?: string }[];
  /** The computer answers now. */
  connected(id: string): boolean;
  inspect(id: string, path: string): Promise<FsPathInfo | null>;
  /** The same bytes on both computers. */
  same(a: Found, b: Found): Promise<boolean>;
};

const isDrivePath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path);
/** A drive path is a Windows computer's, and any other whole path never is; `~` is every computer's own. */
export const mayHold = (path: string, platform: string | undefined): boolean =>
  path.startsWith("~") || !platform || platform === "unknown" ? true : isDrivePath(path) === (platform === "win32");

/** The computer a link's address names, by its name as an address says it or by its id. */
export const namedComputer = (word: string | undefined, computers: readonly { id: string; name: string }[]): string | undefined =>
  word ? computers.find((c) => c.id.toLowerCase() === word.toLowerCase() || computerSlug(c.name) === computerSlug(word))?.id : undefined;

export async function findLinked(at: LinkPlace, deps: FindDeps): Promise<{ found: Found | null; asked: LinkAnswer[] }> {
  const computers = deps.computers();
  const asked: LinkAnswer[] = [];
  const ask = async (ids: readonly (string | undefined)[]): Promise<Map<string, Found>> => {
    const here = new Map<string, Found>();
    const next = [...new Set(ids)].filter((id): id is string => !!id && !asked.some((a) => a.host === id) && mayHold(at.path, computers.find((c) => c.id === id)?.platform));
    const answers = await Promise.all(
      next.map(async (host): Promise<LinkAnswer> => {
        if (!deps.connected(host)) return { host, is: "silent" };
        try {
          const info = await deps.inspect(host, at.path);
          return info ? { host, is: "here", info } : { host, is: "missing" };
        } catch (err) {
          const words = err instanceof Error ? err.message : String(err);
          if (NOT_RELAYED.test(words)) return { host, is: "old" };
          return /^forbidden/i.test(words) ? { host, is: "refused", words } : { host, is: "silent" };
        }
      }),
    );
    for (const a of answers) {
      asked.push(a);
      if (a.is === "here") here.set(a.host, { host: a.host, path: a.info.path, name: a.info.name, size: a.info.size, isDir: a.info.isDir });
    }
    return here;
  };

  const { primary } = deps;
  if (at.named) {
    const there = (await ask([at.named])).get(at.named);
    if (there) return { found: there, asked };
  }
  const first = await ask([primary, at.threadHost, at.bridgeMac]);
  const mine = first.get(primary);
  const threads = at.threadHost ? first.get(at.threadHost) : undefined;
  if (mine && threads && mine !== threads) {
    // Both hold something at that path. The thread meant its own, unless this computer's is the very same file.
    const same = !at.threads && !mine.isDir && !threads.isDir && mine.size === threads.size && (await deps.same(mine, threads).catch(() => false));
    return { found: same ? mine : threads, asked };
  }
  const near = mine ?? threads ?? (at.bridgeMac ? first.get(at.bridgeMac) : undefined);
  if (near) return { found: near, asked };
  // Nowhere it should be: any other computer of his, in the window's own order.
  const rest = await ask(computers.map((c) => c.id));
  return { found: computers.map((c) => rest.get(c.id)).find((f) => !!f) ?? null, asked };
}

const list = (names: readonly string[], word: "and" | "or"): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`);

/** The one line under "Couldn't find …": where it was looked for, and who could not be asked. */
export function lookedWords(asked: readonly LinkAnswer[], nameOf: (host: string) => string): string {
  const by = (is: LinkAnswer["is"]): string[] => asked.filter((a) => a.is === is).map((a) => nameOf(a.host));
  const missing = by("missing");
  const silent = by("silent");
  const old = by("old");
  const said = [
    missing.length ? `It is not on ${list(missing, "or")}.` : "",
    silent.length ? `${sentence(list(silent, "and"))} did not answer.` : "",
    old.length ? `Update Docket on ${list(old, "and")} to look there.` : "",
  ];
  return said.filter(Boolean).join(" ") || "None of your computers has it.";
}

const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
